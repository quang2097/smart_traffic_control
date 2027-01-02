#include "../StrictController.h"
#include "../MirrorController.h"
#include <cassert>
#include <cstdio>

static void checkCycle(uint64_t start) {
    StrictController queue;
    QueueFallback fallback;
    queue.begin();
    fallback.begin(start, true);
    fallback.tick(queue, start + 9999);
    assert(!fallback.active());
    for (unsigned i = 0; i < 4; ++i) {
        const auto green = start + 10000 + i * 35000;
        fallback.tick(queue, green);
        const auto& lamps = fallback.output(queue);
        assert(fallback.active() && lamps.phase == Phase::Green);
        assert(lamps.active.redNorthSouth == (i % 2 != 0));
        assert(lamps.remainingForDirection(i % 2 == 0, green) == 30000);
        assert(lamps.remainingForDirection(i % 2 != 0, green) == 35000);
        fallback.tick(queue, green + 29999);
        assert(lamps.phase == Phase::Green);
        fallback.tick(queue, green + 30000);
        assert(lamps.phase == Phase::Yellow);
        fallback.tick(queue, green + 32999);
        assert(lamps.phase == Phase::Yellow);
        fallback.tick(queue, green + 33000);
        assert(lamps.phase == Phase::Clearance);
        fallback.tick(queue, green + 34999);
        assert(lamps.phase == Phase::Clearance);
        assert(queue.completedId == 0 && queue.active.id == 0 && queue.pending.id == 0);
    }
}

static void reconnect(uint64_t at) {
    StrictController queue;
    QueueFallback fallback;
    queue.begin();
    fallback.begin(0, true);
    fallback.tick(queue, 10000);
    for (uint64_t now = 10001; now <= 45000; ++now) {
        if (now == at) assert(queue.offer(Command(42, true, 15, 3, 2)));
        if (now >= at && (now - at) % 1000 == 0) fallback.accepted(now, false);
        fallback.tick(queue, now);
        const auto& timer = fallback.output(queue);
        if (now < 45000) {
            assert(fallback.active() && !queue.active.id);
            assert(timer.phase == (now < 40000 ? Phase::Green : now < 43000 ? Phase::Yellow : Phase::Clearance));
        }
    }
    assert(!fallback.active() && queue.active.id == 42 && queue.phase == Phase::Green);
    assert(queue.completedId == 0);
    // Loss while a server command is running must not interrupt it or
    // start an unconfirmed pending command.
    assert(queue.offer(Command(43, false, 15, 3, 2)));
    fallback.tick(queue, 56000);
    assert(!fallback.active() && !queue.pending.id && queue.active.id == 42);
    fallback.tick(queue, 60000);
    assert(queue.phase == Phase::Yellow);
    fallback.tick(queue, 63000);
    assert(queue.phase == Phase::Clearance);
    fallback.tick(queue, 65000);
    assert(fallback.active() && queue.completedId == 42 && !fallback.output(queue).active.redNorthSouth);
}

static void emptyQueue(uint64_t start, bool offlineFirst) {
    StrictController queue;
    QueueFallback fallback;
    queue.begin();
    fallback.begin(start, true);
    // Reproduce the trace: the HTTPS retry succeeds mid-green. The null
    // next command should neither reset the countdown nor stop the timer.
    const uint64_t first = start + (offlineFirst ? 10000 : 1200);
    const uint64_t online = first + (offlineFirst ? 4000 : 0);
    fallback.tick(queue, first - 1);
    assert(!fallback.active());
    for (uint64_t now = first; now < first + 140000; now += 100) {
        if (now >= online && (now - online) % 1000 == 0) fallback.accepted(now, true);
        fallback.tick(queue, now);
        const auto& timer = fallback.output(queue);
        const auto elapsed = (now - first) % 35000;
        assert(fallback.active());
        assert(timer.active.redNorthSouth == (((now - first) / 35000) % 2 != 0));
        assert(timer.phase == (elapsed < 30000 ? Phase::Green : elapsed < 33000 ? Phase::Yellow : Phase::Clearance));
        assert(timer.remaining(now) == (elapsed < 30000 ? 30000 : elapsed < 33000 ? 33000 : 35000) - elapsed);
        assert(!queue.active.id && !queue.completedId && !queue.pending.id);
    }
}

static void takeCommandsAndResume() {
    StrictController queue;
    QueueFallback fallback;
    queue.begin();
    fallback.begin(0, true);
    for (uint64_t now = 1000; now <= 101000; now += 100) {
        if (now % 1000 == 0) {
            if (now >= 4000 && now <= 36000) {
                fallback.accepted(now, false);
                assert(queue.offer(Command(101, true, 10, 3, 2)));
            } else if (now >= 37000 && now <= 51000) {
                fallback.accepted(now, false);
                assert(queue.offer(Command(102, false, 10, 3, 2)));
            } else {
                fallback.accepted(now, true);
                queue.cancelPending();
            }
        }
        fallback.tick(queue, now);
        if (now < 36000) assert(fallback.active() && !queue.active.id);
        else if (now < 51000) assert(!fallback.active() && queue.active.id == 101);
        else if (now == 51000) assert(!fallback.active() && queue.pending.id == 102);
        else if (now < 66100) assert(!fallback.active() && queue.active.id == 102);
        else {
            assert(fallback.active() && !queue.active.id && queue.completedId == 102);
            assert(fallback.output(queue).active.redNorthSouth);
        }
    }
}

static void liveHandoff() {
    StrictController queue;
    QueueFallback timer;
    MirrorController mirror;
    queue.begin();
    timer.begin(0, true);
    timer.accepted(0, true);
    timer.tick(queue, 0);
    timer.requestLive();
    timer.tick(queue, 29000);
    assert(!timer.mirroring(queue) && timer.output(queue).phase == Phase::Green);
    timer.tick(queue, 30000);
    assert(timer.output(queue).phase == Phase::Yellow);
    timer.tick(queue, 33000);
    assert(timer.output(queue).phase == Phase::Clearance);
    timer.tick(queue, 35000);
    assert(timer.mirroring(queue) && !timer.active());
    const char* link = "00000000-0000-4000-8000-000000000001";
    const uint8_t eastGreen[] = {0,2,0,0}, conflict[] = {2,2,0,0};
    assert(mirror.offer(link,1,eastGreen,1000,35000) && mirror.phases[1] == 2);
    mirror.tick(36000);
    assert(mirror.phases[1] == 0);
    assert(!mirror.offer(link,2,conflict,1000,36000));
    timer.tick(queue, 60000);
    assert(timer.mirroring(queue) && !timer.active());
    timer.accepted(60000, true);
    timer.tick(queue, 61999);
    assert(!timer.mirroring(queue) && !timer.active());
    timer.tick(queue, 62000);
    assert(timer.active());
}

int main() {
    liveHandoff();
    checkCycle(0);
    checkCycle(0xffffffffULL - 17000);
    reconnect(12200);
    reconnect(41500);
    reconnect(44000);
    emptyQueue(0, false);
    emptyQueue(0, true);
    emptyQueue(0xffffffffULL - 17000, true);
    takeCommandsAndResume();
    StrictController queue;
    QueueFallback fallback;
    queue.begin();
    fallback.begin(0, false);
    fallback.tick(queue, 30000);
    assert(!fallback.active());
    fallback.begin(30000, true);
    fallback.accepted(100001, true);
    fallback.tick(queue, 100000); // loop sampled time just before the reply
    assert(fallback.active());
    fallback.inhibit();
    fallback.tick(queue, 130000);
    fallback.tick(queue, 133000);
    fallback.tick(queue, 135000);
    fallback.tick(queue, 180000);
    assert(!fallback.active() && queue.phase == Phase::Waiting);
    puts("PASS continuous empty queue, offline recovery, countdowns, wraparound, command priority, resume and disable");
}
