from pathlib import Path
import re, json, shutil

ROOT = Path(__file__).resolve().parents[2]
OUT = Path(r'C:\Users\Administrator\.codex\visualizations\2026\10\11\01a12916-bca2-7f33-9e9a-67e79e1474f1\lml-review')
OUT.mkdir(parents=True, exist_ok=True)
(OUT/'dist/vendor').mkdir(parents=True, exist_ok=True)
shutil.copyfile(Path(r'C:\Users\Administrator\.codex\skills\oil-ui\assets\vendor\alpine.min.js'), OUT/'dist/vendor/alpine.min.js')
nav = (ROOT/'src/lib/nav-groups.ts').read_text(encoding='utf-8')
groups=[]
for block in re.split(r'\n  \{\n    key:',nav)[1:]:
    key=re.search(r'"([^"]+)"',block).group(1)
    if key in ('nlp','visual'): continue
    title=re.search(r'title: "([^"]+)"',block).group(1)
    items=[dict(id=a,label=b,path=c) for a,b,c in re.findall(r'\{ id: "([^"]+)", toolId: "[^"]+", label: "([^"]+)", path: "([^"]+)"',block)]
    groups.append(dict(key=key,title=title,items=items))
groups.insert(0,dict(key='home',title='工作台',items=[dict(id='home',label='工作台',path='/home')]))
groups.append(dict(key='settings',title='设置',items=[dict(id='settings-'+a,label=b,path='/settings/'+a) for a,b in [('general','通用'),('ai','AI 与集成'),('data','数据与存储'),('backup','备份与恢复'),('diagnostics','诊断与日志'),('about','关于与更新')]]))

# Each entry describes a real page's objects and actions, rather than a generic dashboard.
C={
'home': ['overview','切换模式','工作环境',['代理','网络','环境变量'],[['工作模式','自动代理 · 开发网络','当前环境'],['居家模式','直连 · 居家网络','可切换']],['模式','配置','状态'],'先确认当前环境，再预览切换影响。','保留模式主操作，收敛时钟和公网信息的视觉权重。'],
'smart-input':['voice','开始试录','输入流程',['输入方式','转写模型','目标窗口'],[['录音','按住左 Alt','等待输入'],['转写','MMX 转写','待录音'],['回填','原输入位置','待转写']],['阶段','动作','状态'],'松开后转写；Esc 取消；切换目标时保留结果。','输入状态与快捷键置于同一主区，历史记录降为次区。'],
'minimax-transcribe':['file','开始转录','音频文件',['语言','转写模型','输出格式'],[['meeting-notes.m4a','07:42 · 12.6 MB','待转录'],['转录结果','逐段文本与时间戳','等待处理']],['对象','信息','状态'],'音频非空且最多 50 MB、500 秒；提交将上传至 MiniMax 并使用账户配额。','左侧文件与参数，右侧文本结果；下载紧邻结果。'],
'minimax-synthesize':['text','生成语音','合成文本',['音色','语速','输出格式'],[['语音预览','生成后播放','等待生成'],['输出文件','MP3 · 24 kHz','尚未生成']],['对象','信息','状态'],'生成后可播放、定位与下载音频。','文本输入与播放器同屏；额度信息不压过主操作。'],
'minimax-subscription':['list','刷新额度','订阅与用量',['订阅类型','资源类型','更新时间'],[['语音合成','字符用量','待查询'],['语音转录','音频时长','待查询'],['套餐信息','到期与额度','待查询']],['资源','计量','状态'],'额度以服务返回为准；查询失败保留上次信息。','额度、更新时间、错误分别表达，不把未知状态画成零。'],
'assets-models':['asset','下载所选文件','模型文件',['仓库 ID','Revision','来源'],[['config.json','2.4 KB','已缓存'],['tokenizer.json','4.8 MB','已缓存'],['model.safetensors','1.1 GB','待下载']],['文件','大小','缓存状态'],'按来源、仓库和 revision 标识资产。','仓库输入、文件清单与缓存详情并列；进度留在文件行。'],
'assets-images':['asset','下载镜像','镜像层',['镜像引用','架构','输出目录'],[['manifest.json','8.2 KB','已读取'],['sha256:8c42…','37.6 MB','待下载'],['sha256:a9f1…','128.3 MB','待下载']],['层 / 文件','大小','状态'],'直接下载 Registry 镜像并导出 OCI 归档。','保持无本地容器服务流程；逐层进度与归档结果就近。'],
'assets-store':['asset','查询安装包','安装包',['Product ID','架构','渠道'],[['应用主包','x64 · Retail','待查询'],['运行时依赖','neutral','待查询'],['收藏更新','已确认版本','待检查']],['包 / 对象','范围','状态'],'确认版本用于更新比较，不会安装软件。','查询与收藏分区；版本、依赖、渠道在结果行明确显示。'],
'assets-materials':['gallery','搜索素材','检索结果',['关键词','来源','许可'],[['工作空间','Unsplash','图片'],['终端图标','Simple Icons','SVG'],['网络连接','公开来源','插画']],['素材','来源','类型'],'导出前核对来源与许可。','检索条固定在结果上方，预览与选中分开，许可放在详情。'],
'agent-trace':['trace','导入会话','会话库',['来源','时间范围','项目'],[['修复配置读取','Codex · 36 个事件','已导入'],['模型下载排查','Codex · 18 个事件','已导入'],['环境诊断整理','WorkBuddy · 27 个事件','已导入']],['会话','来源 / 事件','状态'],'总览与诊断、执行轨迹、原始事件保留各自范围。','会话库、轨迹和证据三段组织；选中对象持续可见。'],
'ec2':['list','刷新实例','EC2 实例',['租户','区域','实例状态'],[['dev-api','ap-east-1 · t3.small','运行中'],['batch-worker','ap-southeast-1 · t3.medium','已停止'],['staging-gateway','ap-east-1 · t3.micro','运行中']],['实例','区域 / 规格','状态'],'启动、停止和重启前显示当前实例与影响。','实例表承担主信息，配置管理收为局部 Tab。'],
'net-proxy':['list','预览应用','代理方案',['代理方案','监听地址','排除规则'],[['开发代理','127.0.0.1:7890','当前方案'],['团队代理','127.0.0.1:8080','可应用'],['直接连接','不使用系统代理','可应用']],['方案','端点','状态'],'应用前预览系统代理与环境变量的变化。','当前系统状态与待应用方案分开；结果保留时间与作用域。'],
'net-interface':['list','刷新网卡','网络接口',['接口类型','网络方案','地址分配'],[['以太网','192.168.31.42','已连接'],['Wi-Fi','未分配地址','未连接'],['虚拟网卡','172.24.80.1','已连接']],['接口','IPv4','状态'],'更改地址与 DNS 前显示原值、目标值及接口。','接口清单与地址、DNS 详情同屏，操作针对选中接口。'],
'env':['list','预览应用','用户变量',['变量名','作用域','Profile'],[['PATH','12 个条目','用户'],['JAVA_HOME','C:\\SDK\\jdk-21','用户'],['UV_CACHE_DIR','D:\\Cache\\uv','用户']],['变量','值 / 条目','作用域'],'应用用户环境变量后，新开终端生效。','变量、项目会话与场景保持原有 Tab，PATH 独立有序编辑。'],
'ports':['list','刷新列表','监听端口',['搜索端口或进程','协议','自动刷新'],[['5173','node.exe · PID 18420','TCP'],['7890','proxy.exe · PID 9036','TCP'],['11434','model-server.exe · PID 12680','TCP']],['端口','进程 / PID','协议'],'结束进程前预览其全部监听端口与可执行路径。','搜索与摘要固定，危险操作在行详情中，保留二次确认。'],
'toolchains-dev':['list','重新检测','检测结果',['生态','工具名称','证据范围'],[['Node.js','v22.20.0 · C:\\Tools\\node','已找到'],['Python','3.12.10 · C:\\Python312','已找到'],['Rust','stable · 用户工具链','需核对']],['工具','版本 / 路径','结果'],'缺少可选工具和多版本共存不自动视为故障。','问题与工具证据同屏；问题点击定位到相关工具。'],
'toolchains-install':['list','刷新安装实例','工具实例',['工具名称','管理来源','更新状态'],[['Git','2.51.0 · winget','已安装'],['uv','0.8.15 · 独立安装','已安装'],['Node.js','22.20.0 · 手动安装','已安装']],['工具','版本 / 来源','状态'],'更新与卸载交由选定管理器执行。','按安装实例比较版本和路径，动作不合并不同来源。'],
'dll-dependencies':['file','分析依赖','依赖树',['PE 文件','搜索目录','解析范围'],[['app.exe','入口文件','待分析'],['KERNEL32.dll','Windows API','待解析'],['VCRUNTIME140.dll','运行时依赖','待解析']],['模块','归属','状态'],'读取文件但不启动或加载被分析程序。','输入路径与依赖树分栏，节点详情保留解析证据和未知状态。'],
'llm-benchmark':['form','开始压测','压测结果',['API Endpoint','模型','并发数'],[['请求数','0','待运行'],['首 token 延迟','—','待运行'],['吞吐量','—','待运行']],['指标','值','状态'],'结果显示请求范围、失败数和时间单位。','参数与结果同屏，运行时保留取消和已完成请求。'],
'decision-lab':['text','运行试验','试验结果',['模型','问题设置','状态约束'],[['候选动作','尚未运行','待试验'],['模型依据','原始响应','待试验'],['状态变化','前后对照','待试验']],['对象','内容','状态'],'区分当前草稿与上次试验输入。','问题和状态编辑作为输入主区，结果明确对应试验批次。'],
'mirrors':['list','测试来源','下载来源',['包管理器','配置层','来源名称'],[['npm','用户配置','未测试'],['PyPI','项目配置','未测试'],['Cargo','索引配置','未测试']],['来源','作用范围','状态'],'HTTP 测试不能替代包管理器自身的下载验证。','个人库与预设同屏；测试证据紧邻对应配置层。'],
'nav':['gallery','添加链接','链接库',['搜索名称或网址','分组','排序'],[['GitHub','代码托管','开发'],['MDN','Web 文档','文档'],['Rust Docs','语言文档','文档']],['名称','用途','分组'],'同步前显示合并与覆盖范围。','搜索与分组做主要导航，链接显示域名，编辑入口固定。'],
'pdf-viewer':['file','打开文件','PDF 注释',['PDF 文件','页码','注释类型'],[['第 1 页','标题与摘要','2 条注释'],['第 3 页','设计约束','4 条注释'],['第 7 页','结论','1 条注释']],['位置','内容','注释'],'定位注释时同步页码和阅读区域。','文档预览为主区，注释列表为可收起辅区。'],
'parquet-viewer':['file','读取文件','数据预览',['Parquet 文件','列筛选','预览行数'],[['event_id','INT64','非空'],['created_at','TIMESTAMP','非空'],['payload','STRING','可空']],['字段','类型','约束'],'显示预览行数、文件总行数和导出范围。','结构与数据保留关联，预览限制就近显示。'],
'file-base64':['text','编码','编码结果',['处理方向','字符编码','输出方式'],[['输入','待输入或导入','未处理'],['输出','编码后显示','未处理']],['区域','范围','状态'],'大文件导出范围与输入一致。','输入与输出并列，方向清晰，复制和保存紧邻结果。'],
'code-stats':['file','开始统计','代码统计',['项目目录','忽略规则','统计范围'],[['TypeScript','142 个文件','待统计'],['Rust','96 个文件','待统计'],['CSS','12 个文件','待统计']],['语言','文件数','状态'],'统计结果包含生效目录和忽略规则。','总量摘要与语言表同屏，目录选择不占用结果区。'],
'image-gen':['text','生成图像','生成结果',['模型','尺寸','输出格式'],[['图像 1','生成后预览','未生成'],['使用记录','请求参数与时间','未生成']],['对象','范围','状态'],'提交会发送提示词与选定附件至服务。','提示词与附件一侧，结果图库另一侧，保留下载与请求状态。'],
'settings-general':['settings','保存设置','外观与操作',['主题','强调色','动态效果'],[['外观与操作','跟随系统','当前设置'],['启动与关闭','关闭时最小化到托盘','当前设置'],['工具可见性','按组管理','当前设置']],['设置','值','状态'],'保存失败时保留未保存的修改。','保持六类设置目录，表单阅读宽度有限制，保存入口稳定。'],
'settings-ai':['settings','保存设置','AI 与集成',['Endpoint','模型','凭据状态'],[['页面自动化','模型与连接','待配置'],['MCP 服务','本机工具服务','未启用'],['外部客户端','连接配置','待配置']],['集成','范围','状态'],'密钥不在页面明文展示。','集成连接、权限范围与连接状态分组，错误靠近对应输入。'],
'settings-data':['settings','保存设置','数据与存储',['缓存目录','数据目录','保留期限'],[['应用数据','用户配置目录','已配置'],['下载缓存','资产与文件','可查看'],['会话恢复','工作区快照','已启用']],['对象','范围','状态'],'清理前显示目录、容量和保留范围。','容量摘要与路径并列；清理单独显示影响清单。'],
'settings-backup':['settings','预览导入','备份与恢复',['备份文件','合并方式','口令'],[['导出','加密 .lml-backup','可操作'],['导入','配置与凭据','待选择'],['恢复范围','逐项对照','待预览']],['操作','内容','状态'],'导出包含凭据；覆盖前逐项预览影响。','导出与恢复两个区域独立，覆盖后果保持直接可见。'],
'settings-diagnostics':['list','运行检查','诊断与日志',['检查范围','日志级别','时间范围'],[['配置检查','文件与有效值','待检查'],['凭据状态','只报告是否存储','待检查'],['操作日志','最近任务','可查看']],['检查项','范围','状态'],'诊断包导出前脱敏。','检查结果和日志分区，当前失败与历史记录区分。'],
'settings-about':['settings','检查更新','关于与更新',['当前版本','更新渠道','CLI 帮助'],[['应用版本','3.0.10','已安装'],['更新状态','尚未检查','待查询'],['CLI 对照','命令与 GUI 操作','可查看']],['项目','信息','状态'],'更新状态以检查结果为准。','版本、更新动作和 CLI 对照分层，不增加营销文案。'],
}
assert set(C)=={x['id'] for g in groups for x in g['items']}
pages=[]
for group in groups:
 for item in group['items']:
  a=C[item['id']]
  pages.append(dict(**item,group=group['title'],kind=a[0],action=a[1],object=a[2],fields=a[3],rows=a[4],columns=a[5],condition=a[6],proposal=a[7]))
(OUT/'dist/catalog.js').write_text('window.REVIEW_GROUPS='+json.dumps(groups,ensure_ascii=False)+';\nwindow.REVIEW_PAGES='+json.dumps(pages,ensure_ascii=False)+';',encoding='utf-8')
for filename in ['index.html','style.css','app.js']:
 shutil.copyfile(Path(__file__).parent/filename,OUT/'dist'/filename)
source_names={
 'home':'HomePage.tsx','smart-input':'VoiceInputPage.tsx','minimax-transcribe':'minimax/MiniMaxPages.tsx','minimax-synthesize':'minimax/MiniMaxPages.tsx','minimax-subscription':'minimax/MiniMaxPages.tsx',
 'assets-models':'ModelResourcesPage.tsx','assets-images':'toolchains/PodmanImagesPage.tsx','assets-store':'StoreAppsPage.tsx','assets-materials':'MaterialsPage.tsx','agent-trace':'agent-trace/AgentTracePage.tsx','ec2':'Ec2Page.tsx',
 'net-proxy':'net/ProxyPage.tsx','net-interface':'net/NetworkPage.tsx','env':'EnvPage.tsx','ports':'PortsPage.tsx','toolchains-dev':'toolchains/DiagnosticsPage.tsx','toolchains-install':'toolchains/ToolManagementPage.tsx','dll-dependencies':'toolchains/DllDependenciesPage.tsx',
 'llm-benchmark':'LlmBenchmarkPage.tsx','decision-lab':'DecisionLabPage.tsx','mirrors':'toolchains/SourceDownloadsPage.tsx','nav':'NavPage.tsx','pdf-viewer':'PdfViewerPage.tsx','parquet-viewer':'ParquetViewerPage.tsx','file-base64':'FileBase64Page.tsx','code-stats':'CodeStatsPage.tsx','image-gen':'ImageGenPage.tsx',
 'settings-general':'settings/SettingsSectionContent.tsx','settings-ai':'settings/SettingsSectionContent.tsx','settings-data':'settings/SettingsSectionContent.tsx','settings-backup':'settings/ConfigBackupSettings.tsx','settings-diagnostics':'settings/SettingsSectionContent.tsx','settings-about':'settings/SettingsSectionContent.tsx'}
inventory=[]
for p in pages:
 source='src/pages/'+source_names[p['id']]
 lines=(ROOT/source).read_text(encoding='utf-8').splitlines()
 evidence=[dict(line=i,text=line.strip()[:180]) for i,line in enumerate(lines,1) if re.search(r'ToolPageHead|PageShell|StaggerList|TabsTrigger|SectionTabs|FileDropzone|aria-live|QueryErrorState|WorkbenchSplit|text-xs',line)]
 inventory.append(dict(id=p['id'],label=p['label'],group=p['group'],route=p['path'],source=source,source_lines=len(lines),evidence=evidence[:22],ui_proposal=p['proposal'],motion_proposal='对象位置稳定；开始即时反馈；失败和取消保留输入与范围；减少动态效果直接显示状态。',mock_coverage='主工作区、筛选、对象详情、状态演示；不含全部二级业务',baseline_visual_verified=False))
(OUT/'dist/coverage.json').write_text(json.dumps(dict(count=len(inventory),excluded_groups=['visual','nlp'],pages=inventory),ensure_ascii=False,indent=2),encoding='utf-8')
table='| 页面 | 源码 | 界面优化目标 |\n|---|---|---|\n'+'\n'.join(f"| {p['label']} | `{p['source']}` | {p['ui_proposal']} |" for p in inventory)
for filename in ['oil-ui-review.md','oil-motion-review.md','validation.md']:
 source=Path(__file__).parent/filename
 if source.exists():
  content=source.read_text(encoding='utf-8').replace('<!-- COVERAGE_TABLE -->',table)
  if '<!-- COVERAGE_TABLE -->' in source.read_text(encoding='utf-8'):
   source.write_text(content,encoding='utf-8')
  (OUT/'dist'/filename).write_text(content,encoding='utf-8')
(Path(__file__).parent/'coverage.json').write_text(json.dumps(dict(count=len(inventory),excluded_groups=['visual','nlp'],pages=inventory),ensure_ascii=False,indent=2),encoding='utf-8')
(OUT/'.openai').mkdir(exist_ok=True)
if not (OUT/'.openai/hosting.json').exists():
 (OUT/'.openai/hosting.json').write_text(json.dumps({'static':{'directory':'dist'}},indent=2),encoding='utf-8')
(OUT/'.gitignore').write_text('.sites-runtime/\n.sites-checkout/\n*.tar.gz\n',encoding='utf-8')
print(json.dumps({'pages':len(pages),'groups':len(groups),'output':str(OUT)},ensure_ascii=False))
