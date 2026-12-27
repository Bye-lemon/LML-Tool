//! Scoped worker QoS and read-only resource counters. Never throttle the UI process.
use serde::Serialize;
use std::sync::atomic::{AtomicBool, Ordering};

static BACKGROUND: AtomicBool = AtomicBool::new(false);
pub(crate) fn set_background(background: bool) {
    BACKGROUND.store(background, Ordering::Relaxed);
}

#[derive(Clone, Debug, Default, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ProcessResources {
    pub cpu_ms: Option<u64>,
    pub working_set_bytes: Option<u64>,
    pub private_bytes: Option<u64>,
    pub read_bytes: Option<u64>,
    pub write_bytes: Option<u64>,
}

/// 本进程名下全部后代进程（node / python / ssh / pnpm 等）的累计用量。
/// 每个字段独立降级：单个子进程打不开、已退出或访问被拒绝时只是不计入该项，
/// 不让一次子进程查询把整份资源报告变成错误。
#[derive(Clone, Debug, Default, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ChildResources {
    /// 本次采样在进程树里确认存在的后代进程数，含拿不到计数的那些。
    pub count: u32,
    pub cpu_ms: Option<u64>,
    pub working_set_bytes: Option<u64>,
    pub private_bytes: Option<u64>,
    pub read_bytes: Option<u64>,
    pub write_bytes: Option<u64>,
}

#[derive(Clone, Debug, Default, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct WorkerResources {
    pub cpu_ms: Option<u64>,
    pub eco_qos_used: bool,
}

#[cfg(windows)]
mod native {
    use super::*;
    use std::{
        cell::RefCell,
        collections::{HashMap, HashSet},
        marker::PhantomData,
        mem::size_of,
        rc::Rc,
        sync::{Mutex, OnceLock},
        time::{Duration, Instant},
    };
    use windows::Win32::{
        Foundation::{CloseHandle, FILETIME, HANDLE},
        System::{
            Diagnostics::ToolHelp::{
                CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W,
                TH32CS_SNAPPROCESS,
            },
            ProcessStatus::{GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS_EX},
            Threading::*,
        },
    };

    fn ticks(time: FILETIME) -> u64 {
        ((time.dwHighDateTime as u64) << 32) | time.dwLowDateTime as u64
    }
    fn thread_cpu() -> Option<u64> {
        let (mut created, mut exit, mut kernel, mut user) = (
            FILETIME::default(),
            FILETIME::default(),
            FILETIME::default(),
            FILETIME::default(),
        );
        // SAFETY: `GetCurrentThread()` pseudo-handle is valid for the call and output pointers are valid stack locals.
        unsafe {
            GetThreadTimes(
                GetCurrentThread(),
                &mut created,
                &mut exit,
                &mut kernel,
                &mut user,
            )
            .ok()?;
        }
        Some(ticks(kernel).saturating_add(ticks(user)))
    }
    /// 一次取数的中间结果。时间戳除了算 CPU 之外还有两个用处：退出时间判断进程是否
    /// 仍在运行，创建时间用来挡住 PID 复用后的无关进程。
    struct Probe {
        created: Option<u64>,
        exited: bool,
        resources: ProcessResources,
    }

    /// 对任意进程句柄取值。三项计数各自失败各自降级，一项不可用不影响另外两项。
    fn probe(process: HANDLE) -> Probe {
        let (mut created, mut exit, mut kernel, mut user) = (
            FILETIME::default(),
            FILETIME::default(),
            FILETIME::default(),
            FILETIME::default(),
        );
        // SAFETY: process 是本函数调用方保证有效的进程句柄，四个缓存区都在栈上。
        let times_ok =
            unsafe { GetProcessTimes(process, &mut created, &mut exit, &mut kernel, &mut user) }
                .is_ok();
        let mut memory = PROCESS_MEMORY_COUNTERS_EX {
            cb: size_of::<PROCESS_MEMORY_COUNTERS_EX>() as u32,
            ..Default::default()
        };
        // SAFETY: cb 与结构体实际大小一致，缓冲由本函数独占。
        let memory_ok = unsafe {
            GetProcessMemoryInfo(
                process,
                (&mut memory as *mut PROCESS_MEMORY_COUNTERS_EX).cast(),
                memory.cb,
            )
            .is_ok()
        };
        let mut io = IO_COUNTERS::default();
        // SAFETY: io 是正确大小的输出缓冲。
        let io_ok = unsafe { GetProcessIoCounters(process, &mut io).is_ok() };
        Probe {
            created: times_ok.then(|| ticks(created)),
            exited: times_ok && ticks(exit) != 0,
            resources: ProcessResources {
                cpu_ms: times_ok.then(|| ticks(kernel).saturating_add(ticks(user)) / 10_000),
                working_set_bytes: memory_ok.then_some(memory.WorkingSetSize as u64),
                private_bytes: memory_ok.then_some(memory.PrivateUsage as u64),
                read_bytes: io_ok.then_some(io.ReadTransferCount),
                write_bytes: io_ok.then_some(io.WriteTransferCount),
            },
        }
    }

    /// 只取计数。宿主进程与子进程走同一段取数逻辑，句柄由调用方负责关闭。
    fn counters(process: HANDLE) -> ProcessResources {
        probe(process).resources
    }

    pub(crate) fn process_resources() -> ProcessResources {
        // SAFETY: GetCurrentProcess 返回伪句柄，不需要也不能关闭。
        unsafe { counters(GetCurrentProcess()) }
    }

    /// 后代进程数上限。正常场景（node / python / ssh / pnpm）只有个位数，设上限只是
    /// 为了让异常的进程树不会把两秒一次的采样拖长。
    const MAX_DESCENDANTS: usize = 256;
    /// 进程快照条数上限，防御性截断；系统进程表通常不到 2000 条。
    const MAX_SNAPSHOT_ENTRIES: usize = 20_000;
    /// 500ms 内的重复查询直接复用上次结果：面板按 2 秒采样，但同一时刻可能有订阅
    /// 推送、手动刷新和任务状态变化三次调用叠在一起。
    const CHILD_CACHE_TTL: Duration = Duration::from_millis(500);

    fn accumulate(total: &mut Option<u64>, value: Option<u64>) {
        if let Some(value) = value {
            *total = Some(total.unwrap_or(0).saturating_add(value));
        }
    }

    /// 遍历 ToolHelp 进程快照，从本进程出发按父子关系取全部后代并汇总计数。
    ///
    /// PID 复用防护：`PROCESSENTRY32W` 只给父 PID，没有创建时间，所以对每个候选进程
    /// 打开后读一次 `GetProcessTimes`，要求「未退出」且「创建时间不早于父进程」。
    /// 这能挡掉「父 PID 已被新进程复用」这类典型误计，成本为零（CPU 计数本来就要读
    /// 时间戳）。更严格的 pid + 创建时间双重比对需要父进程侧的基准值，而 ToolHelp
    /// 拿不到它，因此这里选择工程上够用的轻量做法：打开失败即跳过，绝不让一次子进程
    /// 查询把整份报告变成错误。
    fn descendants() -> ChildResources {
        let mut total = ChildResources::default();
        // SAFETY: 快照句柄在本函数内关闭；每个子进程句柄在当次迭代内关闭。
        unsafe {
            let Ok(snapshot) = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) else {
                return total;
            };
            let mut entries: Vec<(u32, u32)> = Vec::new();
            let mut entry = PROCESSENTRY32W {
                dwSize: size_of::<PROCESSENTRY32W>() as u32,
                ..Default::default()
            };
            let mut current = Process32FirstW(snapshot, &mut entry).is_ok();
            while current && entries.len() < MAX_SNAPSHOT_ENTRIES {
                entries.push((entry.th32ProcessID, entry.th32ParentProcessID));
                current = Process32NextW(snapshot, &mut entry).is_ok();
            }
            let _ = CloseHandle(snapshot);

            let mut children: HashMap<u32, Vec<u32>> = HashMap::new();
            for (pid, parent) in entries {
                if pid != 0 && parent != 0 {
                    children.entry(parent).or_default().push(pid);
                }
            }

            let root = std::process::id();
            let root_created = probe(GetCurrentProcess()).created;
            let mut visited: HashSet<u32> = HashSet::from([root]);
            // (pid, 创建时间)：创建时间未知时不校验单调性，宁可少算也不误算。
            let mut frontier: Vec<(u32, Option<u64>)> = vec![(root, root_created)];
            while let Some((parent, parent_created)) = frontier.pop() {
                let Some(list) = children.get(&parent) else {
                    continue;
                };
                for &pid in list {
                    if total.count as usize >= MAX_DESCENDANTS || !visited.insert(pid) {
                        continue;
                    }
                    // 先用足够宽的权限试一次（同等用户下才能取到内存与 IO），被拒绝
                    // 再退到 QUERY_LIMITED：只少几个字段，至少还能拿到 CPU 时间。
                    let process = OpenProcess(
                        PROCESS_QUERY_LIMITED_INFORMATION
                            | PROCESS_QUERY_INFORMATION
                            | PROCESS_VM_READ,
                        false,
                        pid,
                    )
                    .or_else(|_| OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid));
                    let Ok(process) = process else {
                        continue;
                    };
                    let sampled = probe(process);
                    let _ = CloseHandle(process);
                    if sampled.exited
                        || parent_created
                            .zip(sampled.created)
                            .is_some_and(|(parent, child)| child < parent)
                    {
                        continue;
                    }
                    total.count += 1;
                    accumulate(&mut total.cpu_ms, sampled.resources.cpu_ms);
                    accumulate(
                        &mut total.working_set_bytes,
                        sampled.resources.working_set_bytes,
                    );
                    accumulate(&mut total.private_bytes, sampled.resources.private_bytes);
                    accumulate(&mut total.read_bytes, sampled.resources.read_bytes);
                    accumulate(&mut total.write_bytes, sampled.resources.write_bytes);
                    frontier.push((pid, sampled.created));
                }
            }
        }
        total
    }

    fn child_cache() -> &'static Mutex<Option<(Instant, ChildResources)>> {
        static CACHE: OnceLock<Mutex<Option<(Instant, ChildResources)>>> = OnceLock::new();
        CACHE.get_or_init(|| Mutex::new(None))
    }

    /// 后代进程的累计用量，带 500ms 短缓存。取不到就返回默认值而不是错误。
    pub(crate) fn child_resources() -> ChildResources {
        let mut cache = child_cache().lock().unwrap_or_else(|p| p.into_inner());
        if let Some((at, value)) = cache.as_ref() {
            if at.elapsed() < CHILD_CACHE_TTL {
                return value.clone();
            }
        }
        let value = descendants();
        *cache = Some((Instant::now(), value.clone()));
        value
    }
    struct Qos {
        previous: THREAD_POWER_THROTTLING_STATE,
        eligible: bool,
        applied: bool,
        changed: bool,
        used: bool,
    }
    // Rayon can execute another queued job while a worker waits for parallel work.
    // Preserve every nested scope rather than overwriting the outer restoration state.
    thread_local! { static QOS: RefCell<Vec<Option<Qos>>> = const { RefCell::new(Vec::new()) }; }

    fn apply(state: &THREAD_POWER_THROTTLING_STATE) -> bool {
        // SAFETY: `SetThreadInformation` receives a valid `THREAD_POWER_THROTTLING_STATE` struct with matching byte size.
        unsafe {
            SetThreadInformation(
                GetCurrentThread(),
                ThreadPowerThrottling,
                (state as *const THREAD_POWER_THROTTLING_STATE).cast(),
                size_of::<THREAD_POWER_THROTTLING_STATE>() as u32,
            )
            .is_ok()
        }
    }
    pub(crate) fn refresh_qos() {
        QOS.with(|cell| {
            if let Some(qos) = cell.borrow_mut().last_mut().and_then(Option::as_mut) {
                let desired = qos.eligible && BACKGROUND.load(Ordering::Relaxed);
                if desired == qos.applied {
                    qos.used |= desired;
                    return;
                }
                let state = if desired {
                    THREAD_POWER_THROTTLING_STATE {
                        Version: THREAD_POWER_THROTTLING_CURRENT_VERSION,
                        ControlMask: qos.previous.ControlMask
                            | THREAD_POWER_THROTTLING_EXECUTION_SPEED,
                        StateMask: qos.previous.StateMask | THREAD_POWER_THROTTLING_EXECUTION_SPEED,
                    }
                } else {
                    THREAD_POWER_THROTTLING_STATE {
                        ControlMask: qos.previous.ControlMask
                            | THREAD_POWER_THROTTLING_EXECUTION_SPEED,
                        StateMask: qos.previous.StateMask
                            & !THREAD_POWER_THROTTLING_EXECUTION_SPEED,
                        ..qos.previous
                    }
                };
                if apply(&state) {
                    qos.applied = desired;
                    qos.changed = true;
                    qos.used |= desired;
                }
            }
        });
    }

    pub(crate) struct Execution {
        started: Option<u64>,
        _thread_bound: PhantomData<Rc<()>>,
    }
    impl Execution {
        pub(crate) fn begin(eligible: bool) -> Self {
            let mut previous = THREAD_POWER_THROTTLING_STATE {
                Version: THREAD_POWER_THROTTLING_CURRENT_VERSION,
                ..Default::default()
            };
            // SAFETY: `GetThreadInformation` receives a valid mutable struct pointer matching `size_of::<THREAD_POWER_THROTTLING_STATE>()`.
            let supported = unsafe {
                GetThreadInformation(
                    GetCurrentThread(),
                    ThreadPowerThrottling,
                    (&mut previous as *mut THREAD_POWER_THROTTLING_STATE).cast(),
                    size_of::<THREAD_POWER_THROTTLING_STATE>() as u32,
                )
                .is_ok()
            };
            QOS.with(|cell| {
                cell.borrow_mut().push(supported.then_some(Qos {
                    previous,
                    eligible,
                    applied: previous.ControlMask
                        & previous.StateMask
                        & THREAD_POWER_THROTTLING_EXECUTION_SPEED
                        != 0,
                    changed: false,
                    used: false,
                }))
            });
            refresh_qos();
            Self {
                started: thread_cpu(),
                _thread_bound: PhantomData,
            }
        }
        pub(crate) fn resources(&self) -> WorkerResources {
            WorkerResources {
                cpu_ms: self
                    .started
                    .zip(thread_cpu())
                    .map(|(a, b)| b.saturating_sub(a) / 10_000),
                eco_qos_used: QOS.with(|cell| {
                    cell.borrow()
                        .last()
                        .and_then(Option::as_ref)
                        .is_some_and(|v| v.used)
                }),
            }
        }
    }
    impl Drop for Execution {
        fn drop(&mut self) {
            QOS.with(|cell| {
                if let Some(qos) = cell.borrow_mut().pop().flatten() {
                    if qos.changed {
                        let _ = apply(&qos.previous);
                    }
                }
            });
        }
    }
    #[cfg(test)]
    mod tests {
        use super::*;
        #[test]
        fn scoped_qos_restores_even_after_panic_and_reports_real_counters() {
            fn state() -> Option<THREAD_POWER_THROTTLING_STATE> {
                let mut value = THREAD_POWER_THROTTLING_STATE {
                    Version: THREAD_POWER_THROTTLING_CURRENT_VERSION,
                    ..Default::default()
                };
                // SAFETY: Queries power throttling state for the current thread into a properly initialized `THREAD_POWER_THROTTLING_STATE`.
                unsafe {
                    GetThreadInformation(
                        GetCurrentThread(),
                        ThreadPowerThrottling,
                        (&mut value as *mut THREAD_POWER_THROTTLING_STATE).cast(),
                        size_of::<THREAD_POWER_THROTTLING_STATE>() as u32,
                    )
                    .ok()?;
                }
                Some(value)
            }
            let original = state();
            let previous = BACKGROUND.swap(true, Ordering::Relaxed);
            let result = std::panic::catch_unwind(|| {
                let execution = Execution::begin(true);
                {
                    let benchmark = Execution::begin(false);
                    assert!(!benchmark.resources().eco_qos_used);
                    if let Some(current) = state() {
                        assert_eq!(
                            current.StateMask & THREAD_POWER_THROTTLING_EXECUTION_SPEED,
                            0
                        );
                    }
                }
                QOS.with(|cell| assert_eq!(cell.borrow().len(), 1));
                let mut n = 1u64;
                for value in 1..100_000 {
                    n = std::hint::black_box(n.wrapping_mul(value));
                }
                assert!(execution.resources().cpu_ms.is_some());
                panic!("exercise scoped restoration");
            });
            BACKGROUND.store(previous, Ordering::Relaxed);
            assert!(result.is_err());
            QOS.with(|cell| assert!(cell.borrow().is_empty()));
            if let Some(original) = original {
                let restored = state().unwrap();
                assert_eq!(restored.ControlMask, original.ControlMask);
                assert_eq!(restored.StateMask, original.StateMask);
            }
            let process = process_resources();
            assert!(process.working_set_bytes.is_some_and(|v| v > 0));
            assert!(process.private_bytes.is_some());
            assert!(
                process.cpu_ms.is_some()
                    && process.read_bytes.is_some()
                    && process.write_bytes.is_some()
            );
        }
    }
}
#[cfg(windows)]
pub(crate) use native::{child_resources, process_resources, refresh_qos, Execution};

#[cfg(not(windows))]
pub(crate) fn process_resources() -> ProcessResources {
    ProcessResources::default()
}
#[cfg(not(windows))]
pub(crate) fn child_resources() -> ChildResources {
    ChildResources::default()
}
#[cfg(not(windows))]
pub(crate) fn refresh_qos() {}
#[cfg(not(windows))]
pub(crate) struct Execution;
#[cfg(not(windows))]
impl Execution {
    pub(crate) fn begin(_: bool) -> Self {
        Self
    }
    pub(crate) fn resources(&self) -> WorkerResources {
        WorkerResources::default()
    }
}
