/**
 * Every "there is nothing here" in the app is one of these eight states.
 * The kind decides the words, the quotation and the one way out; the art is
 * chosen from the same kind, so a page never invents its own empty copy.
 */
export type StateKind =
  "unconfigured" | "empty" | "no-results" | "loading" | "running" | "queued" | "failed" | "missing";

export interface StateCopy {
  /** What the user is looking at, stated plainly: no apology, no exclamation mark. */
  title: string;
  /** One line of why it looks like this, or what will happen. Optional for transient states. */
  description?: string;
  /** A short passage that fits the moment. Shown under the description, never on its own. */
  quote: string;
  /** The author, without a leading dash: 老子《道德经》. */
  quoteBy: string;
  /** The one way out. Absent when the right answer is to wait. */
  action?: string;
}

export const STATE_COPY: Record<StateKind, StateCopy> = {
  unconfigured: {
    title: "还没有配置好",
    description: "这里需要一项配置才能开始。",
    quote: "埏埴以为器，当其无，有器之用。",
    quoteBy: "老子《道德经》",
    action: "去添加",
  },
  empty: {
    title: "这里还没有记录",
    description: "等第一次用它，记录会出现在这里。",
    quote: "虚室生白。",
    quoteBy: "庄子《人间世》",
  },
  "no-results": {
    title: "没有匹配的结果",
    description: "数据还在，只是当前的筛选条件没有留下任何一条。",
    quote: "我的语言的界限，就是我的世界的界限。",
    quoteBy: "维特根斯坦《逻辑哲学论》",
    action: "清除条件",
  },
  loading: {
    title: "正在读取",
    description: "第一次打开需要读一次数据，之后会快很多。",
    quote: "人类所有的不幸，都源于不能安静地待在房间里。",
    quoteBy: "帕斯卡《思想录》",
  },
  running: {
    title: "正在后台运行",
    description: "可以先去别的页面，结果会留在这里。",
    quote: "要对一切尚未解决的事保持耐心。",
    quoteBy: "里尔克《给青年诗人的信》",
    action: "取消任务",
  },
  queued: {
    title: "排队中",
    description: "前面的任务结束后会自动开始，不用守在这里。",
    quote: "虽有智慧，不如乘势；虽有镃基，不如待时。",
    quoteBy: "孟子《公孙丑上》",
    action: "取消排队",
  },
  failed: {
    title: "没能完成",
    description: "本机的命令返回了错误，重试通常就能过去；连续失败请看日志。",
    quote: "阻碍行动的，会推进行动；挡在路上的，就成了路。",
    quoteBy: "马可·奥勒留《沉思录》",
    action: "重试",
  },
  missing: {
    title: "缺少必需的组件",
    description: "这个功能要用本机的命令行，装好之后回来即可。",
    quote: "工欲善其事，必先利其器。",
    quoteBy: "孔子《论语·卫灵公》",
    action: "去安装",
  },
};
