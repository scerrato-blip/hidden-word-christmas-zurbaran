/**
 * Builds a fair turn queue containing each player index [0..playerCount-1] once.
 * In "random" mode, shuffles via Fisher-Yates and avoids placing `avoidFirstIndex`
 * first if there are multiple players (prevents back-to-back turns across rounds).
 */
export function buildTurnQueue(playerCount, turnOrder = "random", avoidFirstIndex = null) {
  const count = Math.max(0, Number(playerCount) || 0);
  const queue = Array.from({ length: count }, (_, i) => i);
  if (count <= 1 || turnOrder === "sequential") {
    return queue;
  }

  for (let i = queue.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [queue[i], queue[j]] = [queue[j], queue[i]];
  }

  if (avoidFirstIndex !== null && queue[0] === avoidFirstIndex) {
    const swapIdx = 1 + Math.floor(Math.random() * (queue.length - 1));
    [queue[0], queue[swapIdx]] = [queue[swapIdx], queue[0]];
  }

  return queue;
}

/**
 * Advances to the next speaker in the current round's queue.
 * When everyone in the current round has spoken, starts the next round (with a fresh
 * queue) or marks `finishedAllRounds: true` if `totalRounds` has been reached.
 */
export function advanceTurnState({
  playerCount,
  turnQueue,
  turnPosition = 0,
  currentRound = 1,
  totalRounds = 2,
  turnOrder = "random",
}) {
  const count = Math.max(0, Number(playerCount) || 0);
  if (count === 0) {
    return {
      finishedAllRounds: true,
      currentRound,
      turnPosition: 0,
      turnQueue: [],
      currentPlayerIndex: 0,
    };
  }

  const queue = Array.isArray(turnQueue) && turnQueue.length === count
    ? [...turnQueue]
    : buildTurnQueue(count, turnOrder);

  const nextPos = (Number(turnPosition) || 0) + 1;
  if (nextPos < queue.length) {
    return {
      finishedAllRounds: false,
      currentRound,
      turnPosition: nextPos,
      turnQueue: queue,
      currentPlayerIndex: queue[nextPos],
    };
  }

  const maxRounds = Math.max(0, Number(totalRounds) || 0);
  if (maxRounds > 0 && currentRound >= maxRounds) {
    return {
      finishedAllRounds: true,
      currentRound,
      turnPosition: queue.length,
      turnQueue: queue,
      currentPlayerIndex: queue[queue.length - 1],
    };
  }

  const lastSpeaker = queue[queue.length - 1];
  const nextRound = currentRound + 1;
  const nextQueue = buildTurnQueue(count, turnOrder, lastSpeaker);

  return {
    finishedAllRounds: false,
    currentRound: nextRound,
    turnPosition: 0,
    turnQueue: nextQueue,
    currentPlayerIndex: nextQueue[0],
  };
}

/**
 * Estimates total game duration vs class length (default 45 min).
 * Assumes ~45s overhead per turn for dice roll, guessing, and scoring.
 */
export function estimateClassSchedule({
  playerCount,
  totalRounds = 2,
  timerDurationSec = 60,
  classDurationMin = 45,
}) {
  const players = Math.max(0, Number(playerCount) || 0);
  const rounds = Math.max(0, Number(totalRounds) || 0);
  const speakSec = Math.max(15, Number(timerDurationSec) || 60);
  const classMin = Math.max(10, Number(classDurationMin) || 45);
  const secondsPerTurn = speakSec + 45;

  const effectiveRounds = rounds > 0 ? rounds : 1;
  const totalTurns = players * effectiveRounds;
  const estimatedMinutes = Math.round((totalTurns * secondsPerTurn) / 60);
  const fitsInClass = rounds === 0 ? true : estimatedMinutes <= classMin;

  let suggestedRounds = 1;
  if (players > 0) {
    const minutesPerRound = (players * secondsPerTurn) / 60;
    suggestedRounds = Math.max(1, Math.min(10, Math.floor(classMin / minutesPerRound)));
  }

  return {
    totalTurns,
    estimatedMinutes,
    fitsInClass,
    suggestedRounds,
    classDurationMin: classMin,
  };
}
