export type Evaluation = {
  settings: Record<string, unknown>;
  state: {
    done: boolean; time: number; requested: number; inserted: number; completed: number;
    active: number; removed_open_junction_vehicles: number; waiting_vehicles?: number;
    stop_statistics?: { vehicles: number; totalSeconds: number; meanSeconds: number; maxSeconds: number };
  };
  demandProof: { schema: string; count: number; sha256: string } | null;
};

export function compareEvaluations(fixed: Evaluation, policy: Evaluation) {
  const demandKeys = ['seed','duration','scale','maxVehicles','minRate','maxRate','speedFactor','roadSpeedLimit','groups','removeStoppedOpenJunctions','openJunctionTimeout'];
  const a = fixed.state, b = policy.state;
  const matched = a.done && b.done && Math.abs(a.time - b.time) < 0.00001 &&
    demandKeys.every(key => JSON.stringify(fixed.settings[key]) === JSON.stringify(policy.settings[key])) &&
    a.requested === b.requested && fixed.demandProof?.schema === 'native-offered-demand-v1' &&
    policy.demandProof?.schema === fixed.demandProof.schema && fixed.demandProof.count === a.requested &&
    policy.demandProof.count === b.requested && Boolean(fixed.demandProof.sha256) &&
    fixed.demandProof.sha256 === policy.demandProof.sha256;
  const x = a.stop_statistics, y = b.stop_statistics;
  const validStats = [x, y].every(s => s && s.vehicles > 0 && Number.isFinite(s.totalSeconds) && s.totalSeconds >= 0);
  // Vehicle-weighted totals from Native, never an average of group averages.
  const fixedMean = x && x.vehicles > 0 ? x.totalSeconds / x.vehicles : null;
  const policyMean = y && y.vehicles > 0 ? y.totalSeconds / y.vehicles : null;
  return { matched, fixedMean, policyMean,
    waitingChangePercent: matched && validStats && fixedMean! > 0 ? (fixedMean! - policyMean!) / fixedMean! * 100 : null };
}

export function signalName(phase: unknown) {
  return phase === 0 ? 'Đỏ' : phase === 1 ? 'Vàng' : phase === 2 ? 'Xanh' : 'Chưa có dữ liệu';
}
