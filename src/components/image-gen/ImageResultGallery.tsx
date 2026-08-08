import { useState } from "react";
import { ChevronDown, Download } from "lucide-react";
import { downloadGeneratedImage } from "@/components/image-gen/downloadImage";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { StaggerList } from "@/components/layout/motion";
import { cn } from "@/lib/utils";
import type { GeneratedImageDto } from "@/lib/tauri-commands";

interface ImageResultGalleryProps {
  images: GeneratedImageDto[];
  prefix?: string;
}

export function ImageResultGallery({ images, prefix = "gpt-image" }: ImageResultGalleryProps) {
  const [openPrompts, setOpenPrompts] = useState<Record<number, boolean>>({});

  if (images.length === 0) return null;

  const downloadAll = async () => {
    for (let i = 0; i < images.length; i += 1) {
      await downloadGeneratedImage(images[i], i, prefix);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-muted-foreground text-sm">共 {images.length} 张结果</p>
        <Button type="button" variant="outline" size="sm" className="press-feedback" onClick={() => void downloadAll()}>
          <Download className="mr-1 h-4 w-4" />
          全部下载
        </Button>
      </div>
      <StaggerList className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {images.map((image, index) => (
          <Card key={`${index}-${image.b64.slice(0, 16)}`} className="interactive-card overflow-hidden">
            <CardContent className="p-0">
              <img
                src={`data:image/png;base64,${image.b64}`}
                alt={`生成结果 ${index + 1}`}
                className="aspect-square w-full object-cover"
              />
              <div className="space-y-2 p-3">
                {image.revised_prompt ? (
                  <Collapsible
                    open={openPrompts[index] ?? false}
                    onOpenChange={(open) => setOpenPrompts((prev) => ({ ...prev, [index]: open }))}
                  >
                    <CollapsibleTrigger asChild>
                      <Button type="button" variant="ghost" size="sm" className="h-auto w-full justify-between px-0">
                        <span className="text-muted-foreground text-xs">修订 prompt</span>
                        <ChevronDown
                          className={cn("h-4 w-4 transition-transform", openPrompts[index] && "rotate-180")}
                        />
                      </Button>
                    </CollapsibleTrigger>
                    <CollapsibleContent>
                      <p className="text-muted-foreground text-xs leading-relaxed">{image.revised_prompt}</p>
                    </CollapsibleContent>
                  </Collapsible>
                ) : null}
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  className="press-feedback w-full"
                  onClick={() => void downloadGeneratedImage(image, index, prefix)}
                >
                  <Download className="mr-1 h-4 w-4" />
                  下载
                </Button>
              </div>
            </CardContent>
          </Card>
        ))}
      </StaggerList>
    </div>
  );
}
