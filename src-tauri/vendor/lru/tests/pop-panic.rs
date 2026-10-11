extern crate lru;
use lru::LruCache;
use std::{
    num::NonZeroUsize,
    panic::{catch_unwind, AssertUnwindSafe},
    sync::atomic::{AtomicBool, Ordering},
};

#[test]
fn pop_panicking_key_drop_keeps_list_consistent() {
    static ARMED: AtomicBool = AtomicBool::new(false);
    #[derive(PartialEq, Eq, Hash)]
    struct PanicKey(u32);
    impl Drop for PanicKey {
        fn drop(&mut self) {
            if ARMED.swap(false, Ordering::SeqCst) {
                panic!("PanicKey::drop");
            }
        }
    }
    let mut cache = LruCache::new(NonZeroUsize::new(4).unwrap());
    cache.put(PanicKey(1), "a");
    cache.put(PanicKey(2), "b");
    cache.put(PanicKey(3), "c");
    ARMED.store(true, Ordering::SeqCst);
    assert!(catch_unwind(AssertUnwindSafe(|| {
        cache.pop(&PanicKey(2));
    }))
    .is_err());
    cache.put(PanicKey(4), "d");
    cache.put(PanicKey(5), "e");
    assert_eq!(cache.get(&PanicKey(3)), Some(&"c"));
    assert_eq!(cache.iter().count(), 4);
}
