import type { HashcashProgress, HashcashSettings } from "./core";

export type TimedSample = Pick<HashcashProgress, "checked" | "elapsedMs" | "readyMs" | "proofMs">;

const number = new Intl.NumberFormat("ko-KR", { maximumFractionDigits: 2 });
export const formatNumber = (value: number) => number.format(value);

export function formatTime(ms?: number) {
  if (ms === undefined || !Number.isFinite(ms) || ms < 0) return "—";
  if (ms > 0 && ms < 0.01) return "0.01ms 미만";
  if (ms < 1000) return formatNumber(ms) + "ms";
  if (ms < 60_000) return formatNumber(ms / 1000) + "초";
  if (ms < 3_600_000) return formatNumber(ms / 60_000) + "분";
  if (ms < 86_400_000) return formatNumber(ms / 3_600_000) + "시간";
  if (ms < 365 * 86_400_000) return formatNumber(ms / 86_400_000) + "일";
  const years = ms / (365 * 86_400_000);
  return (years < 10_000 ? formatNumber(years) : years.toExponential(1)) + "년";
}

/** Use completed hashes only. Device setup is included in elapsed, excluded from speed. */
export function hashRate(sample: TimedSample) {
  const span = sample.elapsedMs - (sample.readyMs ?? 0);
  return span > 0 && sample.readyMs !== undefined ? Number(sample.checked) * 1000 / span : 0;
}

export function formatRate(rate: number) {
  if (!(rate > 0)) return "—";
  if (rate >= 1e9) return formatNumber(rate / 1e9) + " GH/s";
  if (rate >= 1e6) return formatNumber(rate / 1e6) + " MH/s";
  if (rate >= 1e3) return formatNumber(rate / 1e3) + " kH/s";
  return formatNumber(rate) + " H/s";
}

/** Geometric expectation at a constant rate. This is not a countdown. */
export function expectedTime(difficulty: number, rate: number) {
  return rate > 0 ? formatTime(1000 * 16 ** difficulty / rate) : "측정 중";
}

export function explainAttempts(settings: HashcashSettings, nonce: string, checked: string,
  cpuChecked: string, gpuChecked: string, native: boolean) {
  const order = BigInt(nonce) - BigInt(settings.startNonce) + 1n;
  const position = "시작 넌스 " + BigInt(settings.startNonce).toLocaleString("ko-KR")
    + "부터 순서대로 세면 " + order.toLocaleString("ko-KR") + "번째 후보입니다. ";
  if (BigInt(gpuChecked) > 0n && BigInt(cpuChecked) > 0n) {
    return position + "CPU와 GPU가 다른 구간을 동시에 확인해 먼저 돌아온 정답을 보여 줍니다. 이미 시작한 계산도 집계하므로 가장 작은 정답이나 순서와 다를 수 있습니다.";
  }
  if (BigInt(gpuChecked) > 0n) {
    return position + "GPU는 정답이 들어 있는 묶음까지 한꺼번에 계산합니다. 다른 난이도의 답도 같은 묶음에 있으면 계산 횟수가 같을 수 있습니다.";
  }
  return position + (!native && order === BigInt(checked)
    ? "CPU는 한 개씩 검사해 정답에서 멈췄습니다. 시작 숫자도 한 번으로 셉니다."
    : "여러 구간에서 완료한 계산을 모두 합산했습니다.");
}
