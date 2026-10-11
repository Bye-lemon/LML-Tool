from pathlib import Path
import json,re,shutil
root=Path(__file__).resolve().parent
site=Path(r'C:\Users\Administrator\.codex\visualizations\2026\10\11\01a12916-bca2-7f33-9e9a-67e79e1474f1\lml-review\dist')
raw=(root/'intents.js').read_text(encoding='utf-8')
intents=json.loads(raw.split('window.PAGE_INTENTS=',1)[1].split(';\nwindow.REVIEW_MCP_CATALOG=',1)[0])
for name,title,key in [('oil-ui-review.md','oil-ui：逐页界面优化稿','layout'),('oil-motion-review.md','oil-motion：逐页状态与动作优化稿','motion')]:
    intro='按当前源码功能逐页设计，保留 Windows Fluent/Mica 方向。共享导航与基础控件，主体围绕各页的输入、操作、结果和风险组织。' if key=='layout' else '本产品的优化重点是状态反馈、定位、取消和上下文保持。oil-motion 对视频或序列帧的适用范围已核对，本稿没有引入无业务需要的视频、图集或滚动长动画。下表是逐页动作设计；Mock 仅演示代表性交互，不代表生产执行链已实现。'
    text='# '+title+'\n\n'+intro+'\n\n| 页面 | 当前功能 | 优化设计 | 源码入口 |\n|---|---|---|---|\n'
    for page,value in intents.items():
        text+='| '+page+' | '+value['function'].replace('|',' / ')+' | '+value[key].replace('|',' / ')+' | '+str(value['source']).replace('|',' / ')+' |\n'
    (root/name).write_text(text,encoding='utf-8')
    shutil.copyfile(root/name,site/name)
html=(root/'index.html').read_text(encoding='utf-8')
html=re.sub(r'(href|src)="([^"?]+\.(?:css|js))"',r'\1="\2?revision=2"',html)
(root/'index.html').write_text(html,encoding='utf-8')
shutil.copyfile(root/'index.html',site/'index.html')
validation='''# 第二版验证范围

2026-10-11。源码映射覆盖视觉工具箱和 NLP 工具箱以外的 33 个入口，113 个局部工作区。各入口采用不同主体结构；结构差异是辅助检查，视觉判断以实际截图为准。

- 三次连续结构检查全部通过：33 个 renderer、目标存在、无重复 ID、排除范围正确。
- 三次连续 DOM 交互检查全部通过：113 次局部 Tab 切换，嵌套 Tab、PDF 注释与页内高亮联动、文件限制、启动项依赖、取消及导航后的晚到响应失效、操作后果预览、备注保存与失败保留输入。
- 33 个入口的 1440×900 浏览器截图完成；无控制台错误、横向溢出、图片加载失败。独立评审逐页检查，最后调整的七页重新截图。
- 代表性入场、任务状态、Tab 切换保留视频和开始/中段/结束三帧；PDF 减少动态效果证据；生图深色 2560×1600 和 500×700 证据。窄窗口提示词与加入队列按钮直接可见。
- 自动提示人工核对：表格和文件投放边界承担功能职责，环境变量大写键名来自真实配置，不为消除提示删除。

这些是审阅 Mock 的验证。Windows 原生窗口、云服务、真实文件分析、模型下载、真实媒体生成和业务执行没有在本稿中验收。静态示例数据与模拟任务不应作为真实服务结果。逐页动作表含下一步实现建议，并非所有建议均已接入生产业务。
'''
(root/'validation.md').write_text(validation,encoding='utf-8')
shutil.copyfile(root/'validation.md',site/'validation.md')
print('Two separate reviews and validation packaged; revision 2 assets set.')
