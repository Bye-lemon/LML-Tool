import { useState } from "react";
import { createRoot } from "react-dom/client";
import { NativeSelect } from "@/components/ui/native-select";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSub,
  DropdownMenuSubTrigger,
  DropdownMenuSubContent,
} from "@/components/ui/dropdown-menu";
import "@/index.css";
function Preview() {
  const [theme, setTheme] = useState(false);
  const [value, setValue] = useState("");
  return (
    <main className="bg-background text-foreground min-h-screen space-y-6 p-8">
      <h1 className="text-xl font-semibold">Fluent 下拉控件验收</h1>
      <button
        onClick={() => {
          document.documentElement.classList.toggle("dark", !theme);
          setTheme(!theme);
        }}
      >
        切换深浅主题
      </button>
      <div className="flex flex-wrap items-center gap-4">
        <NativeSelect aria-label="任务状态筛选" value={value} onChange={(e) => setValue(e.target.value)}>
          <option value="">全部任务</option>
          <option value="active">进行中</option>
          <option value="done">已结束</option>
          <option value="failed">失败</option>
        </NativeSelect>
        <NativeSelect aria-label="禁用筛选" disabled>
          <option>不可用</option>
        </NativeSelect>
        <NativeSelect aria-label="长列表" className="w-60">
          <option value="">选择模型</option>
          {Array.from({ length: 80 }, (_, i) => (
            <option key={i} value={i}>
              模型 {i + 1} · 多语言文本处理
            </option>
          ))}
        </NativeSelect>
        <DropdownMenu>
          <DropdownMenuTrigger className="rounded-md border p-2">操作菜单</DropdownMenuTrigger>
          <DropdownMenuContent>
            <DropdownMenuItem>重新运行</DropdownMenuItem>
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>更多操作</DropdownMenuSubTrigger>
              <DropdownMenuSubContent>
                <DropdownMenuItem>查看记录</DropdownMenuItem>
              </DropdownMenuSubContent>
            </DropdownMenuSub>
            <DropdownMenuItem disabled>暂不可用</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <p role="status">当前筛选：{value || "全部"}</p>
      <div className="w-64 overflow-hidden rounded-md border p-4">
        <label htmlFor="grouped">分组选择</label>
        <NativeSelect id="grouped" className="w-full">
          <option value="">请选择</option>
          <optgroup label="可用">
            <option value="a">本地资源</option>
          </optgroup>
          <optgroup label="不可用" disabled>
            <option value="b">离线资源</option>
          </optgroup>
        </NativeSelect>
      </div>
    </main>
  );
}
createRoot(document.getElementById("root")!).render(<Preview />);
