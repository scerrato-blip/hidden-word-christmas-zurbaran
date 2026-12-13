/**
 * Calculates round scores following the original Hidden Word rules:
 * - Speaker didn't say the word: speaker -2 pts
 * - Everyone guessed correctly: speaker +2 pts and each guesser +2 pts
 * - Nobody guessed correctly: speaker +5 pts
 * - Some guessed correctly: each selected guesser +1 pt, speaker 0 pts
 */
export function calculateRoundScores({ players, currentPlayerIndex, saidWord, guesserIndices }) {
  const safePlayers = players.map((p) => ({ ...p }));
  const deltas = new Array(safePlayers.length).fill(0);
  const validGuessers = Array.from(
    new Set(
      (guesserIndices || [])
        .map((idx) => Number(idx))
        .filter((idx) => Number.isInteger(idx) && idx >= 0 && idx < safePlayers.length && idx !== currentPlayerIndex)
    )
  );

  const totalPossibleGuessers = Math.max(0, safePlayers.length - 1);
  let outcomeType = "partial";
  let summaryMessage = "";

  if (!saidWord) {
    deltas[currentPlayerIndex] = -2;
    outcomeType = "missed";
    summaryMessage = `${safePlayers[currentPlayerIndex]?.name || "Speaker"} missed the hidden word (-2 pts).`;
  } else if (totalPossibleGuessers > 0 && validGuessers.length === totalPossibleGuessers) {
    deltas[currentPlayerIndex] = 2;
    for (const idx of validGuessers) {
      deltas[idx] = 2;
    }
    outcomeType = "perfect";
    summaryMessage = "Perfect round! Everyone gets +2 points!";
  } else if (validGuessers.length === 0) {
    deltas[currentPlayerIndex] = 5;
    outcomeType = "hidden";
    summaryMessage = `Master of disguise! ${safePlayers[currentPlayerIndex]?.name || "Speaker"} gets +5 points!`;
  } else {
    for (const idx of validGuessers) {
      deltas[idx] = 1;
    }
    outcomeType = "partial";
    const names = validGuessers.map((i) => safePlayers[i].name).join(", ");
    summaryMessage = `Nice catch! +1 point to ${names}.`;
  }

  for (let i = 0; i < safePlayers.length; i++) {
    safePlayers[i].score = (safePlayers[i].score || 0) + deltas[i];
  }

  return {
    updatedPlayers: safePlayers,
    deltas,
    outcomeType,
    summaryMessage,
  };
}
