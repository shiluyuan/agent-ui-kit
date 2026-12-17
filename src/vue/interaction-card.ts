import {
  defineComponent,
  h,
  ref,
  computed,
  watch,
  type DefineComponent,
  type PropType,
} from "vue";
import {
  checkAnswers,
  type Entry,
  type Actions,
  type Payload,
} from "../core/index.js";
import { answerRows } from "../core/answer-rows.js";
import { requestCardKey } from "../core/actions.js";
import { useEntryAction } from "./entry-action.js";
import { useCardSettings } from "./card-settings.js";

type QuestionEntry = Extract<Entry, { kind: "interaction" }>;
type Props = {
  sessionId: string;
  entry: QuestionEntry;
  receiptTimeoutMs?: number;
  answer?: Actions["answer"];
};
export const InteractionCard: DefineComponent<Props> = defineComponent({
  name: "AgentInteractionCard",
  props: {
    sessionId: { type: String, required: true },
    entry: { type: Object as PropType<QuestionEntry>, required: true },
    receiptTimeoutMs: Number,
    answer: Function as PropType<Actions["answer"]>,
  },
  setup(props) {
    const identity = computed(() =>
      requestCardKey(props.sessionId, props.entry),
    );
    const action = useEntryAction(() => identity.value, () => props.receiptTimeoutMs),
      validation = ref(""),
      settings = useCardSettings();
    let submitted: Payload<"interaction.answered">["answers"] | undefined;
    watch(
      identity,
      () => {
        submitted = undefined;
        validation.value = "";
      },
      { flush: "sync" },
    );
    function submit(event: SubmitEvent) {
      event.preventDefault();
      const { entry, sessionId, answer } = props;
      if (!answer || entry.status !== "pending" ||
          action.state.value.status === "submitting" ||
          action.state.value.status === "accepted") return;
      const form = new FormData(event.currentTarget as HTMLFormElement);
      // Disabled inputs are not included in FormData. Preserve the exact original
      // payload when retrying a request with an ambiguous outcome.
      const answers: Payload<"interaction.answered">["answers"] =
        action.state.value.status === "unconfirmed" && submitted ? submitted :
        Object.fromEntries(
          entry.request.questions.flatMap((q) => {
            const values = form.getAll(q.id).map(String);
            return !values.length ||
              (q.kind === "text" && !q.required && values[0] === "")
              ? []
              : [[q.id, q.kind === "multiple" ? values : values[0]]];
          }),
        );
      try {
        checkAnswers(entry.request, answers);
      } catch (error) {
        validation.value = String(error);
        return;
      }
      validation.value = "";
      submitted = answers;
      void action.perform(JSON.stringify(answers), (clientRequestId) =>
        answer({
          sessionId,
          runId: entry.runId,
          requestId: entry.id,
          continuation: entry.request.continuation,
          clientRequestId,
          answers,
        }),
      );
    }
    return () => {
      const e = props.entry,
        labels = settings.value.labels,
        status = action.state.value.status;
      const pending = e.status === "pending";
      return h(
        "form",
        {
          key: identity.value,
          class: "auk-card",
          "data-kind": "interaction",
          "aria-label": e.request.title,
          onSubmit: submit,
        },
        [
          h("strong", e.request.title),
          pending
            ? h(
                "fieldset",
                {
                  disabled:
                    !props.answer ||
                    status === "submitting" ||
                    status === "accepted" ||
                    status === "unconfirmed",
                },
                [
                  ...e.request.questions.map((q) =>
                    h("fieldset", { key: q.id }, [
                      h("legend", q.prompt),
                      q.kind === "text"
                        ? h("textarea", {
                            name: q.id,
                            "aria-label": q.prompt,
                            required: q.required,
                          })
                        : q.options?.map((o) =>
                            h("label", { key: o.id }, [
                              h("input", {
                                type:
                                  q.kind === "multiple" ? "checkbox" : "radio",
                                name: q.id,
                                value: o.id,
                              }),
                              o.label,
                            ]),
                          ),
                    ]),
                  ),
                  h("button", { type: "submit" }, labels.answer),
                ],
              )
            : e.answers
              ? answerRows(e).map(({ id, prompt, answer }) =>
                  h("div", { key: id, class: "auk-answer-row" }, [
                    h("strong", prompt), " ", h("span", answer),
                  ]),
                )
              : h("p", e.reason ?? e.status),
          pending && status === "unconfirmed"
            ? h("span", { role: "alert" }, labels.unconfirmed ?? "Delivery unconfirmed")
            : null,
          pending && status === "unconfirmed"
            ? h("button", { type: "submit", disabled: !props.answer }, labels.retry ?? "Try again")
            : null,
          pending && status === "accepted"
            ? h("small", { role: "status" }, labels.pending)
            : null,
          pending && (validation.value || action.state.value.error)
            ? h(
                "span",
                { role: "alert" },
                validation.value || action.state.value.error,
              )
            : null,
        ],
      );
    };
  },
});
