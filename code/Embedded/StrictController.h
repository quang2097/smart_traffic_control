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
