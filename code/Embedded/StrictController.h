#pragma once

#include <stdint.h>

struct Command {
    Command(
        uint32_t number = 0,
        bool redNS = true,
        uint32_t red = 0,
        uint32_t yellow = 0,
        uint32_t clearance = 0
    )
        : id(number),
          redNorthSouth(redNS),
          redSeconds(red),
          yellowSeconds(yellow),
          clearanceSeconds(clearance) {}

    uint32_t id;
    bool redNorthSouth;
    uint32_t redSeconds;
    uint32_t yellowSeconds;
    uint32_t clearanceSeconds;
};

enum class Phase {
    Waiting,
    Green,
    Yellow,
    Clearance
};

class StrictController {
public:
    Phase phase = Phase::Waiting;
    Command active;
    Command pending;
    uint32_t completedId = 0;

    void begin() {
        phase = Phase::Waiting;
        active = Command{};
        pending = Command{};
        completedId = 0;
        deadline = 0;
        hasLast = false;
        lastRedNorthSouth = true;
    }

    bool offer(const Command& command) {
        if (
            command.id == 0 ||
            command.redSeconds < 10 ||
            command.redSeconds > 180 ||
            command.yellowSeconds == 0 ||
            command.yellowSeconds > 60 ||
            command.clearanceSeconds == 0 ||
            command.clearanceSeconds > 60 ||
            command.id <= completedId ||
            command.id == active.id
        ) {
            return false;
        }

        if (pending.id != 0) {
            return
                pending.id == command.id &&
                pending.redNorthSouth == command.redNorthSouth &&
                pending.redSeconds == command.redSeconds &&
                pending.yellowSeconds == command.yellowSeconds &&
                pending.clearanceSeconds == command.clearanceSeconds;
        }

        if (
            (active.id != 0 &&
             active.redNorthSouth == command.redNorthSouth) ||
            (active.id == 0 &&
             hasLast &&
             lastRedNorthSouth == command.redNorthSouth)
        ) {
            return false;
        }

        pending = command;
        return true;
    }

    void cancelPending() {
        pending = Command{};
    }

    void networkFault() {
        cancelPending();
    }

    void tick(uint32_t now) {
        if (phase == Phase::Waiting) {
            if (pending.id != 0) {
                active = pending;
                pending = Command{};
                phase = Phase::Green;
                deadline = now + active.redSeconds * 1000U;
            }
            return;
        }

        if (!reached(now, deadline)) {
            return;
        }

        if (phase == Phase::Green) {
            phase = Phase::Yellow;
            deadline = now + active.yellowSeconds * 1000U;
        } else if (phase == Phase::Yellow) {
            phase = Phase::Clearance;
            deadline = now + active.clearanceSeconds * 1000U;
        } else if (phase == Phase::Clearance) {
            completedId = active.id;
            lastRedNorthSouth = active.redNorthSouth;
            hasLast = true;
            active = Command{};
            phase = Phase::Waiting;
        }
    }

    uint32_t remaining(uint32_t now) const {
        if (phase == Phase::Waiting || reached(now, deadline)) {
            return 0;
        }
        return deadline - now;
    }

    uint32_t remainingForDirection(
        bool northSouth,
        uint32_t now
    ) const {
        uint32_t phaseRemaining = remaining(now);

        if (phase == Phase::Green) {
            if (northSouth == active.redNorthSouth) {
                return phaseRemaining +
                    (active.yellowSeconds + active.clearanceSeconds) * 1000U;
            }
            return phaseRemaining;
        }

        if (phase == Phase::Yellow) {
            if (northSouth == active.redNorthSouth) {
                return phaseRemaining + active.clearanceSeconds * 1000U;
            }
            return phaseRemaining;
        }

        if (
            phase == Phase::Clearance &&
            northSouth == active.redNorthSouth
        ) {
            return phaseRemaining;
        }

        return 0;
    }

private:
    uint32_t deadline = 0;
    bool hasLast = false;
    bool lastRedNorthSouth = true;

    static bool reached(uint32_t now, uint32_t target) {
        return static_cast<int32_t>(now - target) >= 0;
    }
};

// Wokwi queue mode only. The default timer runs while the queue is empty
// or offline. Its cycles never enter the server's command history.
class QueueFallback {
public:
    static constexpr uint32_t offlineMs = 10000;
    static constexpr uint32_t greenSeconds = 30;
    static constexpr uint32_t yellowSeconds = 3;
    static constexpr uint32_t clearanceSeconds = 2;

    void begin(uint64_t now, bool configured) {
        local.begin();
        live = false;
        resumeAt = 0;
        lastAccepted = now;
        enabled = configured;
        queueEmpty = false;
        nextRedNS = false;
    }

    void accepted(uint64_t now, bool empty) {
        if (live) {
            live = false;
            resumeAt = now + clearanceSeconds * 1000ULL;
        }
        lastAccepted = now;
        enabled = true;
        queueEmpty = empty;
    }

    // Disabled or revoked devices must stay red once the current phase ends.
    void inhibit() { enabled = false; }

    // Never cut a local phase short. A linked, paused simulation owns the
    // outputs too, so losing snapshots must not start the default cycle.
    void requestLive() { live = true; inhibit(); }
    bool liveRequested() const { return live; }
    bool mirroring(const StrictController& queue) const {
        return live && !active() && !queue.active.id;
    }

    bool active() const { return local.phase != Phase::Waiting; }

    const StrictController& output(const StrictController& queue) const {
        return active() ? local : queue;
    }

    void tick(StrictController& queue, uint64_t now) {
        const auto ms = static_cast<uint32_t>(now);
        // The other core may have accepted a response just after loop sampled now.
        const bool offline = enabled && now >= lastAccepted && now - lastAccepted >= offlineMs;
        if (offline || !enabled) queue.cancelPending();

        // Finish the full green, yellow and clearance sequence on either
        // side of a handoff. Never advance both timers simultaneously.
        if (active()) {
            local.tick(ms);
            if (active()) return;
        }
        if (mirroring(queue) || now < resumeAt) return;
        queue.tick(ms);
        if (queue.active.id) {
            nextRedNS = !queue.active.redNorthSouth;
            return;
        }
        // A completed command can leave its successor pending until the
        // next tick. Never insert a default cycle between two commands.
        if (!enabled || queue.pending.id || (!offline && !queueEmpty)) return;

        local.begin();
        local.offer(Command(1, nextRedNS, greenSeconds, yellowSeconds, clearanceSeconds));
        local.tick(ms);
        nextRedNS = !nextRedNS;
    }

private:
    StrictController local;
    bool live = false;
    uint64_t resumeAt = 0;
    uint64_t lastAccepted = 0;
    bool enabled = false;
    bool queueEmpty = false;
    bool nextRedNS = false;
};
