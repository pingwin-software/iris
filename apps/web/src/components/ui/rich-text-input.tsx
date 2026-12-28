import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { editorDomToRichText, richTextToEditorHtml } from "@/lib/rich-text";
import { cn } from "@/lib/utils";

interface RichTextInputProps {
  id?: string;
  /** Text with **bold** markers (see lib/rich-text.ts). */
  value: string | null | undefined;
  onChange: (value: string) => void;
  onBlur?: () => void;
  /** Enter adds a line; otherwise the field stays on one line. */
  multiline?: boolean;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  /** Classes for the positioning wrapper (e.g. flex sizing in a row). */
  wrapperClassName?: string;
  /** Where the bar opens; "below" for a field at the top edge of a clipping card. */
  toolbarPlacement?: "above" | "below";
  style?: React.CSSProperties;
  "aria-label"?: string;
  "aria-labelledby"?: string;
  "aria-invalid"?: boolean;
  "aria-describedby"?: string;
}

// execCommand is deprecated but remains the one way to edit a contenteditable
// with native undo; jsdom has none, so every call is guarded.
function exec(command: string, value?: string): void {
  if (typeof document.execCommand === "function") {
    document.execCommand(command, false, value);
  }
}

type CaseTransform = "upper" | "lower";

function applyCase(text: string, transform: CaseTransform): string {
  return transform === "upper"
    ? text.toLocaleUpperCase("sr-Latn-RS")
    : text.toLocaleLowerCase("sr-Latn-RS");
}

// Rewrites the selected text (the whole field when nothing is selected) in
// place, text node by text node, so bold runs and the selection survive.
function transformCase(root: HTMLElement, transform: CaseTransform): void {
  const selection = window.getSelection();
  const range =
    selection && selection.rangeCount > 0 && !selection.isCollapsed
      ? selection.getRangeAt(0)
      : null;
  const inside = range !== null && root.contains(range.commonAncestorContainer);
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  while (walker.nextNode()) nodes.push(walker.currentNode as Text);
  for (const node of nodes) {
    let start = 0;
    let end = node.data.length;
    if (inside && range) {
      if (!range.intersectsNode(node)) continue;
      if (node === range.startContainer) start = range.startOffset;
      if (node === range.endContainer) end = range.endOffset;
    }
    const next =
      node.data.slice(0, start) +
      applyCase(node.data.slice(start, end), transform) +
      node.data.slice(end);
    // Same length for Serbian text, so the selection offsets stay valid.
    if (next !== node.data && next.length === node.data.length) {
      const saved = inside && range ? range.cloneRange() : null;
      node.data = next;
      if (saved && selection) {
        selection.removeAllRanges();
        selection.addRange(saved);
      }
    }
  }
}

const toolbarButton =
  "iris-focusable flex h-6 min-w-6 items-center justify-center rounded px-1 text-[11px] leading-none text-[color:var(--iris-ink-soft)] hover:bg-muted hover:text-foreground";

/**
 * A text field with a tiny formatting bar (bold, capitals, small letters) that
 * shows while the field has focus. What is typed is what prints: bold shows as
 * bold here and is stored as **markers**.
 */
export function RichTextInput({
  id,
  value,
  onChange,
  onBlur,
  multiline = false,
  placeholder,
  disabled = false,
  className,
  wrapperClassName,
  toolbarPlacement = "above",
  style,
  ...aria
}: RichTextInputProps): React.JSX.Element {
  const { t } = useTranslation();
  const editorRef = useRef<HTMLDivElement>(null);
  // The value the DOM currently shows; the DOM is only rewritten when the form
  // hands in something else (reset, setValue), so typing keeps its caret.
  const shownValue = useRef<string | null>(null);
  const [boldActive, setBoldActive] = useState(false);
  const current = value ?? "";

  useLayoutEffect(() => {
    const editor = editorRef.current;
    if (!editor || shownValue.current === current) return;
    editor.innerHTML = richTextToEditorHtml(current);
    shownValue.current = current;
  }, [current]);

  const emit = useCallback((): void => {
    const editor = editorRef.current;
    if (!editor) return;
    const next = editorDomToRichText(editor, multiline);
    // An emptied field keeps a stray <br>; clear it so the placeholder shows.
    if (!next && editor.innerHTML) editor.innerHTML = "";
    if (next === shownValue.current) return;
    shownValue.current = next;
    onChange(next);
  }, [multiline, onChange]);

  const syncBoldState = useCallback((): void => {
    if (typeof document.queryCommandState !== "function") return;
    try {
      setBoldActive(document.queryCommandState("bold"));
    } catch {
      setBoldActive(false);
    }
  }, []);

  const toggleBold = (): void => {
    editorRef.current?.focus();
    exec("bold");
    emit();
    syncBoldState();
  };

  const changeCase = (transform: CaseTransform): void => {
    const editor = editorRef.current;
    if (!editor) return;
    transformCase(editor, transform);
    emit();
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    const modifier = event.ctrlKey || event.metaKey;
    const key = event.key.toLowerCase();
    if (modifier && key === "b") {
      event.preventDefault();
      toggleBold();
      return;
    }
    // Italic and underline do not print, so they are not offered.
    if (modifier && (key === "i" || key === "u")) {
      event.preventDefault();
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      if (multiline) {
        exec("insertLineBreak");
        emit();
      }
    }
  };

  const handlePaste = (event: React.ClipboardEvent<HTMLDivElement>): void => {
    // Paste as text: formatting from Word or a web page never comes along.
    event.preventDefault();
    const pasted = event.clipboardData.getData("text/plain");
    exec("insertText", multiline ? pasted : pasted.replace(/\s*\r?\n\s*/g, " "));
    emit();
  };

  return (
    <div className={cn("group/rich relative", wrapperClassName)}>
      <div
        ref={editorRef}
        id={id}
        role="textbox"
        aria-multiline={multiline}
        aria-disabled={disabled || undefined}
        contentEditable={!disabled}
        suppressContentEditableWarning
        spellCheck={false}
        data-placeholder={placeholder}
        className={cn(
          "min-h-[2.25em] whitespace-pre-wrap break-words [overflow-wrap:anywhere] empty:before:pointer-events-none empty:before:text-[color:var(--iris-ink-faint)] empty:before:content-[attr(data-placeholder)]",
          disabled && "opacity-60",
          className,
        )}
        style={style}
        onInput={emit}
        onBlur={onBlur}
        onKeyDown={handleKeyDown}
        onKeyUp={syncBoldState}
        onMouseUp={syncBoldState}
        onFocus={syncBoldState}
        onPaste={handlePaste}
        onDrop={(event) => event.preventDefault()}
        {...aria}
      />
      {!disabled && (
        <div
          role="toolbar"
          aria-label={t("richText.toolbar")}
          // Shown only while typing in the field. The buttons keep the
          // selection (no focus on mouse down) and stay out of the tab order
          // so tabbing through the form is unchanged; Ctrl+B covers bold.
          className={cn(
            "absolute right-0 z-10 hidden items-center gap-0.5 rounded-md border border-border bg-card p-0.5 shadow-sm group-focus-within/rich:flex",
            toolbarPlacement === "below" ? "top-full mt-1" : "-top-7",
          )}
          onMouseDown={(event) => event.preventDefault()}
        >
          <button
            type="button"
            tabIndex={-1}
            title={t("richText.bold")}
            aria-label={t("richText.bold")}
            aria-pressed={boldActive}
            onClick={toggleBold}
            className={cn(toolbarButton, "font-bold", boldActive && "bg-muted text-foreground")}
          >
            B
          </button>
          <button
            type="button"
            tabIndex={-1}
            title={t("richText.uppercase")}
            aria-label={t("richText.uppercase")}
            onClick={() => changeCase("upper")}
            className={toolbarButton}
          >
            AA
          </button>
          <button
            type="button"
            tabIndex={-1}
            title={t("richText.lowercase")}
            aria-label={t("richText.lowercase")}
            onClick={() => changeCase("lower")}
            className={toolbarButton}
          >
            aa
          </button>
        </div>
      )}
    </div>
  );
}
