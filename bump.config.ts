import { defineConfig } from "bumpp";

export default defineConfig({
  commit: "chore(release): 发布 {version}",
  // 先提交并通过手动 PR 审核；合并后再打标签，避免 Release 指向合并前的提交。
  tag: false,
  push: false,
  files: [
    "package.json",
    "package-lock.json",
    "src-tauri/tauri.conf.json",
    "src-tauri/Cargo.toml",
    "src-tauri/Cargo.lock",
  ],
});
