#define _POSIX_C_SOURCE 200809L
#include <errno.h>
#include <fcntl.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <poll.h>
#include <unistd.h>

int uvr_host_line(const char *line);
void uvr_host_tick(void);
void uvr_host_eof(void);

/* This process exists only to demonstrate the C ABI. Another language or
 * runtime that can call native code through FFI — Java, Python, Lua — can
 * drive the same interface. Here C owns only stdin bytes and a
 * hundred-millisecond polling clock, matching the Rust host's TICK;
 * protocol transitions and their effects cross uvr_replica_*. */
int main(void) {
    if (fcntl(STDIN_FILENO, F_SETFL, O_NONBLOCK) < 0) return 1;
    char *pending = NULL;
    size_t used = 0, capacity = 0;
    for (;;) {
        struct pollfd input = { .fd = STDIN_FILENO, .events = POLLIN };
        int ready = poll(&input, 1, 100);
        if (ready < 0 && errno != EINTR) return 1;
        if (ready == 0) {
            uvr_host_tick();
            continue;
        }
        char bytes[4096];
        ssize_t count = read(STDIN_FILENO, bytes, sizeof(bytes));
        if (count < 0 && (errno == EAGAIN || errno == EINTR)) continue;
        if (count < 0) return 1;
        if (count == 0) break;
        if (used + (size_t)count + 1 > capacity) {
            size_t next = capacity ? capacity * 2 : 8192;
            while (next < used + (size_t)count + 1) next *= 2;
            char *larger = realloc(pending, next);
            if (larger == NULL) return 1;
            pending = larger;
            capacity = next;
        }
        memcpy(pending + used, bytes, (size_t)count);
        used += (size_t)count;
        pending[used] = '\0';
        char *start = pending;
        for (;;) {
            char *newline = memchr(start, '\n', used - (size_t)(start - pending));
            if (newline == NULL) break;
            *newline = '\0';
            if (*start && uvr_host_line(start) != 0) return 1;
            start = newline + 1;
        }
        used -= (size_t)(start - pending);
        memmove(pending, start, used);
    }
    free(pending);
    uvr_host_eof();
    return 0;
}
