/**
 * 修改自 VelaWatchFaceEditor（GPL-3.0，作者 YULIANGMAX），2026-12-10：
 * manifest.xml 编辑器主题由 oneDark 改为浅色（白纸 + 暖灰行号栏 + teal 光标/选中）
 * 上游：vendor/VelaWatchFaceEditor/src/components/editor/CodeMirrorEditor.tsx；改动明细见 app-web/MODIFICATIONS.md。
 */

import { forwardRef, useImperativeHandle, useRef, useMemo, useEffect, useCallback } from "react";
import CodeMirror, {
  ReactCodeMirrorRef,
  EditorView,
  Extension,
  ViewUpdate,
} from "@uiw/react-codemirror";
import { xml } from "@codemirror/lang-xml";
import { StreamLanguage, defaultHighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { lua } from "@codemirror/legacy-modes/mode/lua";
import { undo, redo, undoDepth, redoDepth, indentWithTab } from "@codemirror/commands";
import { keymap } from "@codemirror/view";

export type CodeLanguage = "lua" | "xml" | "text";

export interface CodeEditorStats {
  line: number;
  col: number;
  totalLines: number;
  charCount: number;
}

export interface CodeMirrorEditorProps {
  value: string;
  onChange?: (value: string) => void;
  language?: CodeLanguage;
  placeholder?: string;
  readOnly?: boolean;
  autoFocus?: boolean;
  className?: string;
  onCursorChange?: (stats: CodeEditorStats) => void;
  onHistoryChange?: (status: { canUndo: boolean; canRedo: boolean }) => void;
  onSaveShortcut?: () => void;
}

export interface CodeMirrorEditorHandle {
  undo: () => boolean;
  redo: () => boolean;
  canUndo: () => boolean;
  canRedo: () => boolean;
  focus: () => void;
  getView: () => EditorView | undefined;
}

/**
 * 亮色化（HoroSmith 2026-12-10，dev.14）：真机反馈「ui 界面暗色部分改为亮色」。
 * 这里原来挂的是 oneDark + 深蓝自定义主题，整个 XML/脚本编辑器是全 app 唯一的深色页面，
 * 一进「编辑 XML」界面就从暖纸色跳到深夜蓝。改成与主界面同一套亮色（白纸 + 暖灰行号栏，
 * 光标/选中用 --teal），语法高亮交给 CodeMirror 自带的浅色高亮样式。
 */
const customLightTheme = EditorView.theme({
  "&": {
    height: "100%",
    backgroundColor: "#ffffff",
    color: "#232a33",
    fontSize: "13px",
    fontFamily: "Consolas, 'Fira Code', Monaco, 'Courier New', monospace",
  },
  ".cm-scroller": {
    fontFamily: "inherit",
    lineHeight: "1.6",
    overflow: "auto !important",
    height: "100% !important",
  },
  ".cm-gutters": {
    backgroundColor: "#f7f5ef",
    color: "#8d887d",
    borderRight: "1px solid #e4e0d6",
    userSelect: "none",
    paddingRight: "4px",
  },
  ".cm-activeLineGutter": {
    backgroundColor: "#efece4",
    color: "#5c574d",
  },
  ".cm-activeLine": {
    backgroundColor: "rgba(40, 114, 114, 0.05)",
  },
  "&.cm-focused .cm-cursor": {
    borderLeftColor: "#287272",
    borderLeftWidth: "2px",
  },
  "&.cm-focused .cm-selectionBackground, ::selection": {
    backgroundColor: "rgba(40, 114, 114, 0.18) !important",
  },
  ".cm-matchingBracket, .cm-nonmatchingBracket": {
    backgroundColor: "rgba(223, 90, 56, 0.14)",
    outline: "1px solid #df5a38",
    color: "#151a20 !important",
  },
}, { dark: false });

export const CodeMirrorEditor = forwardRef<CodeMirrorEditorHandle, CodeMirrorEditorProps>(
  function CodeMirrorEditor(
    {
      value,
      onChange,
      language = "text",
      placeholder = "代码内容为空",
      readOnly = false,
      autoFocus = false,
      className = "",
      onCursorChange,
      onHistoryChange,
      onSaveShortcut,
    },
    ref,
  ) {
    const editorRef = useRef<ReactCodeMirrorRef>(null);
    const onSaveShortcutRef = useRef(onSaveShortcut);
    const onCursorChangeRef = useRef(onCursorChange);
    const onHistoryChangeRef = useRef(onHistoryChange);

    useEffect(() => {
      onSaveShortcutRef.current = onSaveShortcut;
      onCursorChangeRef.current = onCursorChange;
      onHistoryChangeRef.current = onHistoryChange;
    });

    // 语言语法扩展
    const languageExtension = useMemo<Extension | null>(() => {
      switch (language) {
        case "lua":
          return StreamLanguage.define(lua);
        case "xml":
          return xml();
        default:
          return null;
      }
    }, [language]);

    // 快捷键映射扩展（Tab 缩进与 Mod-s 拦截）
    const keymapExtension = useMemo<Extension>(() => {
      return keymap.of([
        indentWithTab,
        {
          key: "Mod-s",
          run: () => {
            if (onSaveShortcutRef.current) {
              onSaveShortcutRef.current();
              return true;
            }
            return false;
          },
        },
      ]);
    }, []);

    // 组合所有扩展
    const extensions = useMemo<Extension[]>(() => {
      const list: Extension[] = [
        customLightTheme,
        syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
        keymapExtension,
        EditorView.lineWrapping,
      ];
      if (languageExtension) {
        list.push(languageExtension);
      }
      return list;
    }, [keymapExtension, languageExtension]);

    // 视口更新回调：光标行列与撤销/重做状态感知
    const handleUpdate = useCallback((viewUpdate: ViewUpdate) => {
      const view = viewUpdate.view;
      if (viewUpdate.selectionSet || viewUpdate.docChanged) {
        const head = view.state.selection.main.head;
        const lineObj = view.state.doc.lineAt(head);
        const col = head - lineObj.from + 1;
        onCursorChangeRef.current?.({
          line: lineObj.number,
          col,
          totalLines: view.state.doc.lines,
          charCount: view.state.doc.length,
        });
      }

      if (viewUpdate.docChanged || viewUpdate.selectionSet) {
        const canUndo = undoDepth(view.state) > 0;
        const canRedo = redoDepth(view.state) > 0;
        onHistoryChangeRef.current?.({ canUndo, canRedo });
      }
    }, []);

    // 暴露撤销、重做、光标等操控句柄给外部工具栏
    useImperativeHandle(
      ref,
      () => ({
        undo: () => {
          const view = editorRef.current?.view;
          if (view) {
            return undo(view);
          }
          return false;
        },
        redo: () => {
          const view = editorRef.current?.view;
          if (view) {
            return redo(view);
          }
          return false;
        },
        canUndo: () => {
          const state = editorRef.current?.view?.state;
          return state ? undoDepth(state) > 0 : false;
        },
        canRedo: () => {
          const state = editorRef.current?.view?.state;
          return state ? redoDepth(state) > 0 : false;
        },
        focus: () => {
          editorRef.current?.view?.focus();
        },
        getView: () => editorRef.current?.view,
      }),
      [],
    );

    return (
      <div className={`cm-editor-container ${className}`}>
        <CodeMirror
          ref={editorRef}
          value={value}
          height="100%"
          style={{ height: "100%", width: "100%", flex: 1, minHeight: 0, display: "flex", flexDirection: "column" }}
          theme="dark"
          basicSetup={{
            lineNumbers: true,
            highlightActiveLineGutter: true,
            highlightSpecialChars: true,
            history: true,
            foldGutter: true,
            drawSelection: true,
            dropCursor: true,
            allowMultipleSelections: true,
            indentOnInput: true,
            syntaxHighlighting: true,
            bracketMatching: true,
            closeBrackets: true,
            autocompletion: true,
            rectangularSelection: true,
            crosshairCursor: false,
            highlightActiveLine: true,
            highlightSelectionMatches: true,
            closeBracketsKeymap: true,
            defaultKeymap: true,
            searchKeymap: true,
            historyKeymap: true,
            foldKeymap: true,
            completionKeymap: true,
            lintKeymap: true,
          }}
          extensions={extensions}
          onChange={onChange}
          onUpdate={handleUpdate}
          placeholder={placeholder}
          readOnly={readOnly}
          editable={!readOnly}
          autoFocus={autoFocus}
        />
      </div>
    );
  },
);
