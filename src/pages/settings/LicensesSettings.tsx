import { useState } from "react";
import { openThirdPartyLicenses } from "@/lib/tauri-commands";
import { notifyOperationError } from "@/lib/feedback";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";

/** 许可证清单随安装包分发，这里只提供打开入口，不在页面里塞全文。 */
export default function LicensesSettings() {
  const [opening, setOpening] = useState(false);

  async function open() {
    setOpening(true);
    try {
      await openThirdPartyLicenses();
    } catch (error) {
      notifyOperationError("打开许可证清单失败", error);
    } finally {
      setOpening(false);
    }
  }

  return (
    <Card as="section" className="space-y-3 p-4" aria-labelledby="licenses-heading">
      <div>
        <h3 id="licenses-heading" className="text-sm font-semibold">
          第三方许可证
        </h3>
        <p className="text-muted-foreground mt-1 text-xs">
          安装包内附带全部 Rust 依赖的许可证声明与全文，清单由 src-tauri/Cargo.lock 生成；增删依赖后需要重新生成。
        </p>
      </div>
      <Button type="button" size="sm" variant="outline" disabled={opening} onClick={() => void open()}>
        {opening ? "正在打开…" : "打开许可证清单"}
      </Button>
    </Card>
  );
}
