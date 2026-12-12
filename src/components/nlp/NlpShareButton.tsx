import { Share2 } from "@/components/ui/fluent-icons";
import { Button } from "@/components/ui/button";
import { captureNlpSelection } from "@/lib/nlp-resources";
export function NlpShareButton() {
  return (
    <Button
      variant="outline"
      size="sm"
      tooltip="文本共享（Ctrl+Shift+Space）"
      onPointerDown={() => captureNlpSelection()}
      onClick={() => document.dispatchEvent(new Event("lml-open-nlp-share"))}
    >
      <Share2 className="size-4" />
      文本共享
    </Button>
  );
}
