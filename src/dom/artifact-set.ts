import { mountArtifactEditor } from "./artifact-editor.js";
import type {
  TextRevision,
  TextChangeRequest,
  RevisionResult,
} from "../core/text-artifact.js";
export interface ArtifactSetOptions {
  files: readonly { id: string; name: string }[];
  read: (id: string, signal: AbortSignal) => Promise<readonly TextRevision[]>;
  save: (
    id: string,
    change: TextChangeRequest,
    signal: AbortSignal,
  ) => Promise<RevisionResult>;
  onEditing?: (value: boolean) => void;
}
/** Read only the selected document. Lock navigation while a draft is open. */
export function mountArtifactSet(
  root: HTMLElement,
  options: ArtifactSetOptions,
) {
  const doc = root.ownerDocument,
    wrap = doc.createElement("section"),
    select = doc.createElement("select"),
    body = doc.createElement("div"),
    info = doc.createElement("span");
  wrap.className = "auk-files";
  select.setAttribute("aria-label", "选择工作区文件");
  const ids = new Set<string>();
  for (const file of [
    { id: "", name: "工作区文件 · " + options.files.length },
    ...options.files,
  ]) {
    if (ids.has(file.id)) throw Error("Duplicate file");
    ids.add(file.id);
    const option = doc.createElement("option");
    option.value = file.id;
    option.textContent = file.name;
    select.append(option);
  }
  info.setAttribute("role", "status");
  wrap.append(select, info, body);
  root.replaceChildren(wrap);
  let request: AbortController | undefined,
    dispose: (() => void) | undefined,
    locked = false,
    active = "";
  select.onchange = async () => {
    if (locked) {
      select.value = active;
      return;
    }
    request?.abort();
    dispose?.();
    dispose = undefined;
    const id = (active = select.value);
    info.textContent = "";
    if (!id) return;
    request = new AbortController();
    const signal = request.signal;
    info.textContent = "读取中…";
    try {
      const history = await options.read(id, signal);
      if (signal.aborted) return;
      dispose = mountArtifactEditor(body, {
        title: "",
        history,
        save: (change, cancel) => options.save(id, change, cancel),
        onEditing(value) {
          select.disabled = locked = value;
          options.onEditing?.(value);
        },
      });
      info.textContent = "";
    } catch {
      if (!signal.aborted) {
        info.textContent = "文件读取失败，请重新选择。";
        select.value = active = "";
      }
    }
  };
  return () => {
    request?.abort();
    dispose?.();
    select.onchange = null;
    wrap.remove();
  };
}
