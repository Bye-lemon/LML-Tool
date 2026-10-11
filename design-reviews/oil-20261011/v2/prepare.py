from pathlib import Path
import json, shutil, re
HERE=Path(__file__).resolve().parent
SITE=Path(r'C:\Users\Administrator\.codex\visualizations\2026\10\11\01a12916-bca2-7f33-9e9a-67e79e1474f1\lml-review')
DEST=SITE/'dist'
groups=[('system-notes.md',['home','agent-trace','ec2','net-proxy','net-interface','env','ports']),('assets-notes.md',['assets-models','assets-images','assets-store','assets-materials','toolchains-dev','toolchains-install','dll-dependencies','llm-benchmark','decision-lab','mirrors']),('tools-notes.md',['smart-input','minimax-transcribe','minimax-synthesize','minimax-subscription','nav','pdf-viewer','parquet-viewer','file-base64','code-stats','image-gen']),('settings-notes.md',['settings-general','settings-ai','settings-data','settings-backup','settings-diagnostics','settings-about'])]
old=json.loads((HERE.parent/'coverage.json').read_text(encoding='utf-8'))
source={p['id']:p['source'] for p in old['pages']}
intents={}
specific_motion={'smart-input':'按住、松开、转写、回填分阶段；恢复正文独立保留，取消不覆盖已完成结果。','minimax-transcribe':'提交后固定上传与转录状态；字幕格式切换保留来源和当前编辑，不虚构取消 API。','minimax-synthesize':'生成状态在播放器原位替换；播放进度与定位同步；历史原文不随草稿改变。','minimax-subscription':'刷新保留上次更新时间和用量；未知数据不画成零；不播放额度庆祝动画。','nav':'搜索和分组只过滤资源墙；编辑和同步状态留在对应工作区。','pdf-viewer':'选择注释同步页码和高亮；缩放以纸张为中心，保持选中批注可见。','parquet-viewer':'分页、排序和 SQL 状态只更新数据网格；结构与 Row group 选择身份稳定。','file-base64':'方向切换显示对应输入类型；转换后原位替换输出，预览截断边界直接显示。','code-stats':'扫描进度固定；语言和文件明细共享结果身份；取消保留上次完整报告。','image-gen':'草稿画布、蒙版编辑和队列状态互不覆盖；取消只影响对应任务；结果原位替换。'}
report='# 第二版：按现有功能逐页重做\n\n本轮修正上一版主体同构的问题。只共享导航、标题、控件和 Windows Fluent 视觉，33 个入口各有独立 renderer，各局部工作区提供不同内容。\n\n'
for filename,ids in groups:
 content=(HERE/filename).read_text(encoding='utf-8')
 rows=[line.strip().strip('|').split('|') for line in content.splitlines() if line.startswith('|')][2:]
 assert len(rows)==len(ids),(filename,len(rows),len(ids))
 for page,row in zip(ids,rows):
  vals=[x.strip() for x in row]
  if filename=='settings-notes.md':fun=vals[1];layout=vals[1];motion=vals[2]
  elif filename=='tools-notes.md':fun=vals[1];layout=vals[2];motion=specific_motion[page]
  else:fun=vals[1];layout=vals[2];motion=vals[3]
  intents[page]={'function':fun,'layout':layout,'motion':motion,'source':source[page]}
 report+='\n'+content+'\n'
assert len(intents)==33
mcp_source=(HERE.parents[2]/'src-tauri/src/mcp/catalog.rs').read_text(encoding='utf-8')
mcp=[]
for key,label,block in re.findall(r'\w+: \("([^"]+)", "([^"]+)"\) => \[(.*?)\n    \]',mcp_source,re.S):
 mcp.append(dict(id=key,label=label,tools=[dict(id=a,name=b,description=c) for a,b,c in re.findall(r'\("([^"]+)", "([^"]+)", "([^"]+)"\)',block)]))
(HERE/'intents.js').write_text('window.PAGE_INTENTS='+json.dumps(intents,ensure_ascii=False,indent=2)+';\nwindow.REVIEW_MCP_CATALOG='+json.dumps(mcp,ensure_ascii=False)+';',encoding='utf-8')
(HERE/'redesign-report.md').write_text(report,encoding='utf-8')
for name in ['index.html','style.css','refinements.css','app.js','pages-system.js','pages-assets.js','pages-tools.js','pages-settings.js','intents.js','redesign-report.md']:
 shutil.copyfile(HERE/name,DEST/name)
shutil.copyfile(DEST/'catalog.js',HERE/'catalog.js')
print(json.dumps({'pages':len(intents),'site':str(SITE)},ensure_ascii=False))

