// ui/editor/inline-complete.ts —— C-048：Cursor Tab 式内联补全（幽灵建议）
// 行为：编辑器里打字停手 0.7s → 轻量续写 → 光标后灰字幽灵提示；Tab 采纳、Esc 取消、再打字即失效。
// 采纳后短静默窗防「采纳→再触发」自嗨；位置变了的迟到结果不上屏。
import { EditorView, ViewPlugin, Decoration, keymap, WidgetType, type DecorationSet, type ViewUpdate, type PluginValue } from '@codemirror/view';
import { StateEffect, StateField, type Extension } from '@codemirror/state';
import type { AgentService } from '../../core/service';

interface Suggestion {
  text: string;
  pos: number;
  docLen: number;
}

let svcRef: () => AgentService | null = () => null;
let enabledRef: () => boolean = () => false;
let suppressUntil = 0;

const setSuggestion = StateEffect.define<Suggestion | null>();

class GhostWidget extends WidgetType {
  constructor(private readonly text: string) {
    super();
  }

  eq(other: GhostWidget): boolean {
    return other.text === this.text;
  }

  toDOM(): HTMLElement {
    const span = createSpan({ cls: 'sb-ghost', text: this.text });
    span.setAttribute('aria-hidden', 'true');
    return span;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

const suggField = StateField.define<Suggestion | null>({
  create: () => null,
  update(v, tr) {
    for (const e of tr.effects) if (e.is(setSuggestion)) return e.value;
    if (tr.docChanged) return null;
    return v;
  },
  provide: (f) =>
    EditorView.decorations.from(f, (v): DecorationSet =>
      v ? Decoration.set([Decoration.widget({ widget: new GhostWidget(v.text), side: 1 }).range(v.pos)]) : Decoration.none,
    ),
});

function accept(view: EditorView): boolean {
  const s = view.state.field(suggField);
  if (!s) return false;
  if (view.state.selection.main.head !== s.pos || view.state.doc.length !== s.docLen) {
    view.dispatch({ effects: setSuggestion.of(null) });
    return true;
  }
  suppressUntil = Date.now() + 1200; // 采纳后静默窗，防自嗨回环
  view.dispatch({
    changes: { from: s.pos, insert: s.text },
    selection: { anchor: s.pos + s.text.length },
    effects: setSuggestion.of(null),
    userEvent: 'input.accept',
  });
  return true;
}

function dismiss(view: EditorView): boolean {
  if (!view.state.field(suggField)) return false;
  view.dispatch({ effects: setSuggestion.of(null) });
  return true;
}

class GhostPlugin implements PluginValue {
  private timer: number | null = null;
  private ctl: AbortController | null = null;

  constructor(private readonly view: EditorView) {}

  update(u: ViewUpdate): void {
    if (!u.docChanged && !u.selectionSet) return;
    this.cancel();
    if (u.docChanged && u.startState.selection.main.empty) this.schedule();
  }

  private cancel(): void {
    if (this.timer !== null) window.clearTimeout(this.timer);
    this.timer = null;
    this.ctl?.abort();
    this.ctl = null;
  }

  private schedule(): void {
    if (!enabledRef() || Date.now() < suppressUntil) return;
    const sel = this.view.state.selection.main;
    if (!sel.empty) return;
    const head = sel.head;
    this.timer = window.setTimeout(() => {
      void (async () => {
        const state = this.view.state;
        const h = state.selection.main.head;
        if (!state.selection.main.empty || h !== head) return;
        const before = state.doc.sliceString(Math.max(0, h - 3000), h);
        if (before.trim().length < 2) return; // 前文太短=纯幻觉位，不建议
        const after = state.doc.sliceString(h, Math.min(state.doc.length, h + 800));
        this.ctl = new AbortController();
        try {
          const text = (await svcRef()?.complete(before, after, this.ctl.signal)) ?? '';
          if (!text) return;
          // 位置/文档没变才上屏
          if (this.view.state.selection.main.head !== h) return;
          this.view.dispatch({ effects: setSuggestion.of({ text, pos: h, docLen: this.view.state.doc.length }) });
        } catch {
          /* 取消/失败静默 */
        }
      })();
    }, 700);
  }

  destroy(): void {
    this.cancel();
  }
}

const ghostPlugin = ViewPlugin.fromClass(GhostPlugin);

/** 注册到编辑器：serviceRef=服务句柄，enabled=设置开关（关=扩展仍在但零触发） */
export function inlineCompleteExtension(serviceRef: () => AgentService | null, enabled: () => boolean): Extension {
  svcRef = serviceRef;
  enabledRef = enabled;
  return [
    suggField,
    ghostPlugin,
    keymap.of([
      { key: 'Tab', run: accept },
      { key: 'Escape', run: dismiss },
    ]),
  ];
}
