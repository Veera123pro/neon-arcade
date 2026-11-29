const { onDocumentUpdated } = require('firebase-functions/v2/firestore');
const { initializeApp } = require('firebase-admin/app');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');

initializeApp();
const db = getFirestore();
const WIN_LINES = [[0,1,2],[3,4,5],[6,7,8],[0,3,6],[1,4,7],[2,5,8],[0,4,8],[2,4,6]];
function winnerOf(board) {
  for (const [a,b,c] of WIN_LINES) if (board[a] && board[a] === board[b] && board[a] === board[c]) return board[a];
  return null;
}

// Runs on the trusted server, calculates match outcome, and writes leaderboard scores.
exports.resolveCompletedMatch = onDocumentUpdated('rooms/{roomId}', async event => {
  const before = event.data.before.data();
  const after = event.data.after.data();
  if (before.status !== 'active' || after.status !== 'active' || !Array.isArray(after.board) || after.board.length !== 9) return;
  if (JSON.stringify(before.board) === JSON.stringify(after.board)) return;
  const winner = winnerOf(after.board);
  const draw = !winner && after.board.every(Boolean);
  if (!winner && !draw) return;
  const roomRef = event.data.after.ref;
  await db.runTransaction(async tx => {
    const currentSnap = await tx.get(roomRef);
    if (!currentSnap.exists) return;
    const room = currentSnap.data();
    if (room.status !== 'active' || JSON.stringify(room.board) !== JSON.stringify(after.board)) return;
    tx.update(roomRef, { status: 'finished', winner: winner || null, finishedAt: FieldValue.serverTimestamp() });
    if (winner) {
      const player = room.players?.[winner];
      if (!player?.uid) return;
      const scoreRef = db.collection('leaderboard').doc(player.uid);
      const scoreSnap = await tx.get(scoreRef);
      tx.set(scoreRef, { uid: player.uid, name: String(player.name || 'Player').slice(0,18), wins: (scoreSnap.exists ? Number(scoreSnap.data().wins || 0) : 0) + 1, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    }
  });
});
