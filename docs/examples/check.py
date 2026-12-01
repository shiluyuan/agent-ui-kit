"""Validate the design fixtures, selected invariants and their entity identities."""
import json
from copy import deepcopy
from pathlib import Path

from jsonschema import Draft202012Validator, FormatChecker

DOCS = Path(__file__).resolve().parents[1]


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


def read(name):
    return [json.loads(line) for line in (DOCS / "examples" / name).read_text(encoding="utf-8").splitlines()]


def check_log(rows, validator):
    ids, seen = {}, {}
    session, last = rows[0]["sessionId"], 0
    tasks, pending, revisions, tools, messages = {}, {}, {}, {}, {}
    closed_runs, artifacts = {}, set()
    for event in rows:
        validator.validate(event)
        key, seq, kind = event["id"], event["sequence"], event["type"]
        require(event["sessionId"] == session, "cross-session event")
        if key in ids:
            require(ids[key] == event, "conflicting immutable event")
            continue
        require(seq > last and seq not in seen, "late or conflicting sequence")
        ids[key], seen[seq], last = event, key, seq
        run, data = event["runId"], event["data"]
        if kind.startswith(("approval.", "interaction.")):
            req = (run, kind.split(".")[0], data["requestId"])
            if kind.endswith(".requested"):
                require(req not in pending, "overlapping request")
                pending[req] = data
            else:
                require(req in pending, "result has no request")
                original = pending.pop(req)
                if kind == "approval.resolved":
                    require(data["optionId"] in {o["id"] for o in original["options"]}, "wrong option")
                if kind == "interaction.answered":
                    for q in original["questions"]:
                        require(not q["required"] or q["id"] in data["answers"], "missing required answer")
        elif kind.startswith("tool."):
            call = (run, data["callId"])
            require(tools.get(call) != "tool.completed", "tool updated after result")
            tools[call] = kind
        elif kind in {"message.delta", "message.snapshot", "message.completed"}:
            msg = (run, data["messageId"])
            before, complete = messages.get(msg, ("", False))
            if kind == "message.delta":
                require(not complete, "delta after final")
                messages[msg] = (before + data["text"], False)
            else:
                require(not complete, "message already complete")
                messages[msg] = (data["text"], kind == "message.completed")
        elif kind.startswith("activity."):
            activity = (run, data["activityId"])
            current = revisions.get(activity, 0)
            if kind == "activity.delta":
                require(data["baseRevision"] == current and current > 0, "missing activity baseline")
            require(data["revision"] > current, "stale activity")
            revisions[activity] = data["revision"]
        elif kind in {"task.linked", "task.updated"}:
            task = data["taskId"]
            if kind == "task.linked":
                require(task not in tasks, "second origin for same task")
                if "originMessageId" in data:
                    require((data["originRunId"], data["originMessageId"]) in messages, "missing origin")
            else:
                require(task in tasks and data["revision"] > tasks[task]["revision"], "unlinked or stale task")
            tasks[task] = data
        elif kind == "artifact.saved":
            artifacts.add((data["artifactId"], data["version"]))
        elif kind == "run.status":
            status = data["status"]
            prior = closed_runs.get(run)
            outcomes = {"succeeded", "failed", "cancelled", "interrupted"}
            if prior and status != prior:
                if status == "ended":
                    continue
                require(prior == "ended" and status in outcomes, "conflicting closed run")
            if status in outcomes | {"paused", "ended"}:
                closed_runs[run] = status
    return messages, tasks, artifacts, pending


def main():
    schema = json.loads((DOCS / "contracts/ui-event.schema.json").read_text(encoding="utf-8"))
    Draft202012Validator.check_schema(schema)
    validator = Draft202012Validator(schema, format_checker=FormatChecker())
    single, background, options, workspace = [read(name) for name in (
        "conversation.jsonl", "background.jsonl", "optional-families.jsonl", "workspace.jsonl"
    )]
    covered = {e["type"] for e in single + background + options + workspace}
    check_log(workspace, validator)
    require(covered == set(schema["properties"]["type"]["enum"]), "event catalog coverage mismatch")
    messages, _, _, pending = check_log(single + single[-1:], validator)
    require(messages[("r-1","m-answer")] == ("提交时附上运行记录。", True) and not pending, "final text or approval")
    kinds = [e["type"] for e in single]
    required_order = ["tool.input.ready","approval.requested","approval.resolved","tool.started","tool.completed"]
    require([k for k in kinds if k in required_order] == required_order, "tool/approval order")
    _, tasks, artifacts, _ = check_log(background, validator)
    require(set(tasks) == {"t-summary","t-index"} and len(artifacts) == 2, "background isolation")
    require(tasks["t-index"]["currentRunId"] == "r-index-2", "retry owner")
    reply = next(i for i,e in enumerate(background) if e["runId"] == "r-chat" and e["type"] == "run.status")
    active_tasks = check_log(background[:reply + 1], validator)[1]
    require(len(active_tasks) == 2 and all(t["status"] == "running" for t in active_tasks.values()), "chat blocked")
    after_answer = next(i for i,e in enumerate(options) if e["type"]=="interaction.answered")
    require(len(check_log(options[:after_answer+1],validator)[3])==2, "answer cleared other requests")
    require(not check_log(options, validator)[3], "unsettled requests")
    for invalid in [
        {**single[0], "type": "unknown.event"},
        {**single[0], "sequence": 9007199254740992},
        {**single[0], "runId": None},
        {**options[4], "runId": None},
    ]:
        require(not validator.is_valid(invalid), "invalid frame accepted")
    mutations = [deepcopy(single), deepcopy(options)]
    resolution = next(e for e in mutations[0] if e["type"]=="approval.resolved")
    resolution["data"]["optionId"] = "not-offered"
    patch = next(e for e in mutations[1] if e["type"]=="activity.delta")
    patch["data"]["baseRevision"] += 1
    for invalid_log in mutations:
        try:
            check_log(invalid_log, validator)
        except ValueError:
            continue
        raise ValueError("invalid transition accepted")
    print(f"OK: {len(single)+len(background)+len(options)+len(workspace)} events, {len(covered)} event types, 6 negative cases rejected")


if __name__ == "__main__":
    main()
