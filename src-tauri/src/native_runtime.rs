//! Scoped worker QoS and read-only resource counters. Never throttle the UI process.
use serde::Serialize;
use std::sync::atomic::{AtomicBool, Ordering};

static BACKGROUND: AtomicBool = AtomicBool::new(false);
pub(crate) fn set_background(background: bool) {
    BACKGROUND.store(background, Ordering::Relaxed);
}

#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProcessResources {
    pub cpu_ms: Option<u64>,
    pub working_set_bytes: Option<u64>,
    pub private_bytes: Option<u64>,
    pub read_bytes: Option<u64>,
    pub write_bytes: Option<u64>,
}

#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkerResources {
    pub cpu_ms: Option<u64>,
    pub eco_qos_used: bool,
}

#[cfg(windows)]
mod native {
    use super::*;
    use std::{cell::RefCell, marker::PhantomData, mem::size_of, rc::Rc};
    use windows::Win32::{
        Foundation::FILETIME,
        System::{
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
    pub(crate) fn process_resources() -> ProcessResources {
        unsafe {
            let process = GetCurrentProcess();
            let (mut created, mut exit, mut kernel, mut user) = (
                FILETIME::default(),
                FILETIME::default(),
                FILETIME::default(),
                FILETIME::default(),
            );
            let cpu_ms = GetProcessTimes(process, &mut created, &mut exit, &mut kernel, &mut user)
                .ok()
                .map(|_| ticks(kernel).saturating_add(ticks(user)) / 10_000);
            let mut memory = PROCESS_MEMORY_COUNTERS_EX {
                cb: size_of::<PROCESS_MEMORY_COUNTERS_EX>() as u32,
                ..Default::default()
            };
            let memory_ok = GetProcessMemoryInfo(
                process,
                (&mut memory as *mut PROCESS_MEMORY_COUNTERS_EX).cast(),
                memory.cb,
            )
            .is_ok();
            let mut io = IO_COUNTERS::default();
            let io_ok = GetProcessIoCounters(process, &mut io).is_ok();
            ProcessResources {
                cpu_ms,
                working_set_bytes: memory_ok.then_some(memory.WorkingSetSize as u64),
                private_bytes: memory_ok.then_some(memory.PrivateUsage as u64),
                read_bytes: io_ok.then_some(io.ReadTransferCount),
                write_bytes: io_ok.then_some(io.WriteTransferCount),
            }
        }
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
pub(crate) use native::{process_resources, refresh_qos, Execution};

#[cfg(not(windows))]
pub(crate) fn process_resources() -> ProcessResources {
    ProcessResources::default()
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
