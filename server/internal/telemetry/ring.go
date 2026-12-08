package telemetry

import "sync"

// RingBuffer is a thread-safe fixed-capacity circular buffer retaining the most recent N elements.
type RingBuffer[T any] struct {
	mu    sync.RWMutex
	buf   []T
	cap   int
	head  int
	count int
}

// NewRingBuffer creates a RingBuffer with capacity cap (defaults to 60 if cap <= 0).
func NewRingBuffer[T any](cap int) *RingBuffer[T] {
	if cap <= 0 {
		cap = 60
	}
	return &RingBuffer[T]{
		buf: make([]T, cap),
		cap: cap,
	}
}

// Push appends item to the buffer, evicting the oldest entry when full.
func (r *RingBuffer[T]) Push(item T) {
	r.mu.Lock()
	defer r.mu.Unlock()

	if r.count < r.cap {
		idx := (r.head + r.count) % r.cap
		r.buf[idx] = item
		r.count++
		return
	}
	r.buf[r.head] = item
	r.head = (r.head + 1) % r.cap
}

// Snapshot returns a chronological (oldest-to-newest) copy of stored elements.
func (r *RingBuffer[T]) Snapshot() []T {
	r.mu.RLock()
	defer r.mu.RUnlock()

	out := make([]T, r.count)
	for i := 0; i < r.count; i++ {
		out[i] = r.buf[(r.head+i)%r.cap]
	}
	return out
}

// Latest returns the most recently pushed element.
func (r *RingBuffer[T]) Latest() (T, bool) {
	r.mu.RLock()
	defer r.mu.RUnlock()

	var zero T
	if r.count == 0 {
		return zero, false
	}
	idx := (r.head + r.count - 1) % r.cap
	return r.buf[idx], true
}

// Len returns the current number of stored elements.
func (r *RingBuffer[T]) Len() int {
	r.mu.RLock()
	defer r.mu.RUnlock()
	return r.count
}
