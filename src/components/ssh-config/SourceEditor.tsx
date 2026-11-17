import CodeMirror from "@uiw/react-codemirror";
import { EditorView } from "@codemirror/view";
import { useResolvedEditorTheme } from "@/hooks/useResolvedEditorTheme";

interface SshSourceEditorProps {
  value: string;
  onChange: (value: string) => void;
}

export function SshSourceEditor({ value, onChange }: SshSourceEditorProps) {
  const theme = useResolvedEditorTheme();
  return (
    <div className="h-[clamp(320px,calc(100dvh-21rem),760px)] max-h-full min-h-0 overflow-hidden rounded-lg border">
      <CodeMirror
        value={value}
        height="100%"
        className="h-full [&_.cm-editor]:h-full"
        theme={theme}
        onChange={onChange}
        basicSetup={{
          lineNumbers: true,
          foldGutter: false,
          highlightActiveLine: true,
          autocompletion: false,
          bracketMatching: false,
          closeBrackets: false,
        }}
        extensions={[EditorView.lineWrapping, EditorView.contentAttributes.of({ "aria-label": "SSH 配置原文" })]}
      />
    </div>
  );
}
