
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.5/firebase-app.js';

import {
  getAuth,
  signInAnonymously,
  linkWithPopup,
  GoogleAuthProvider,
  onAuthStateChanged
} from 'https://www.gstatic.com/firebasejs/10.12.5/firebase-auth.js';

import {
  getFirestore,
  collection,
  doc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp
} from 'https://www.gstatic.com/firebasejs/10.12.5/firebase-firestore.js';

import { firebaseConfig } from './firebase-config.js';

// ========================================
// 1. HTML ELEMENTS
// ========================================

const $ = id => document.getElementById(id);

const boardEl = $('board');
const statusEl = $('status');
const noticeEl = $('notice');

const lines = [
  [0, 1, 2],
  [3, 4, 5],
  [6, 7, 8],
  [0, 3, 6],
  [1, 4, 7],
  [2, 5, 8],
  [0, 4, 8],
  [2, 4, 6]
];

// ========================================
// 2. FIREBASE VARIABLES
// ========================================

let auth = null;
let db = null;
let user = null;

let currentRoom = null;
let unsubscribeRoom = null;
let unsubscribeAuth = null;

let localBoard = Array(9).fill('');
let localTurn = 'X';
let localFinished = false;

// ========================================
// 3. GENERAL FUNCTIONS
// ========================================

function setNotice(message, error = false) {
  noticeEl.textContent = message;
  noticeEl.classList.toggle('error', error);
}

function cleanName(value) {
  return value.trim().replace(/[<>]/g, '').slice(0, 18) || 'Player';
}

function getWinningLine(board) {
  return lines.find(line =>
    line.every(i => board[i] && board[i] === board[line[0]])
  ) || null;
}

function generateRoomCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

  return Array.from(
    { length: 6 },
    () => chars[Math.floor(Math.random() * chars.length)]
  ).join('');
}

function isMyTurn(room) {
  return Boolean(
    user &&
    room.players &&
    room.players[room.turn] &&
    room.players[room.turn].uid === user.uid
  );
}

// ========================================
// 4. GAME BOARD
// ========================================

function showBoard(
  board,
  winnerLine = null,
  online = false,
  finished = false
) {
  boardEl.replaceChildren();

  board.forEach((value, index) => {
    const button = document.createElement('button');

    button.className =
      `cell${value === 'O' ? ' o' : ''}` +
      `${winnerLine?.includes(index) ? ' win' : ''}`;

    button.textContent = value;

    button.setAttribute('role', 'gridcell');

    button.setAttribute(
      'aria-label',
      `Cell ${index + 1}${value ? ', ' + value : ', empty'}`
    );

    button.disabled =
      Boolean(value) ||
      finished ||
      (online && (!currentRoom || !isMyTurn(currentRoom)));

    button.addEventListener('click', () => {
      if (online) {
        playOnline(index);
      } else {
        playLocal(index);
      }
    });

    boardEl.append(button);
  });
}

// ========================================
// 5. LOCAL GAME
// ========================================

function paintLocal() {
  const winning = getWinningLine(localBoard);

  if (winning) {
    localFinished = true;
    statusEl.textContent =
      `🎉 Player ${localBoard[winning[0]]} wins!`;
  } else if (localBoard.every(Boolean)) {
    localFinished = true;
    statusEl.textContent = '🤝 Draw game!';
  } else {
    statusEl.textContent = `Player ${localTurn}'s turn`;
  }

  $('roomBadge').textContent = 'LOCAL GAME';
  $('leaveRoom').hidden = true;

  $('scoreX').textContent = '0';
  $('scoreO').textContent = '0';

  showBoard(
    localBoard,
    winning,
    false,
    localFinished
  );
}

function playLocal(index) {
  if (localFinished || localBoard[index]) return;

  localBoard[index] = localTurn;

  if (
    !getWinningLine(localBoard) &&
    !localBoard.every(Boolean)
  ) {
    localTurn = localTurn === 'X' ? 'O' : 'X';
  }

  paintLocal();
}

function newLocalGame() {
  if (currentRoom) {
    setNotice(
      'Leave the multiplayer room before starting a local game.'
    );
    return;
  }

  localBoard = Array(9).fill('');
  localTurn = 'X';
  localFinished = false;

  paintLocal();

  setNotice('New local game started.');
}

// ========================================
// 6. MULTIPLAYER ROOM DISPLAY
// ========================================

function paintRoom(room) {
  currentRoom = room;

  $('roomBadge').textContent = `ROOM ${room.code}`;
  $('roomCode').textContent = room.code;
  $('leaveRoom').hidden = false;

  const board = room.board || Array(9).fill('');
  const winning = getWinningLine(board);

  const finished = room.status === 'finished';
  const waiting = room.status === 'waiting';

  if (waiting) {
    statusEl.textContent =
      `Room ${room.code}: waiting for a friend to join.`;
  } else if (finished && room.winner) {
    statusEl.textContent =
      `🎉 ${room.players?.[room.winner]?.name || 'Player'} (${room.winner}) wins!`;
  } else if (finished) {
    statusEl.textContent = '🤝 Draw game!';
  } else {
    const playerName =
      room.players?.[room.turn]?.name || 'Player';

    statusEl.textContent =
      `${playerName} (${room.turn})'s turn` +
      `${isMyTurn(room) ? ' — your move' : ''}`;
  }

  showBoard(
    board,
    winning,
    true,
    finished || waiting || Boolean(winning)
  );

  $('scoreX').textContent =
    room.players?.X?.name || 'Waiting';

  $('scoreO').textContent =
    room.players?.O?.name || 'Waiting';
}

// ========================================
// 7. PLAY ONLINE
// ========================================

async function playOnline(index) {
  const room = currentRoom;

  if (
    !room ||
    room.status !== 'active' ||
    !isMyTurn(room) ||
    room.board[index] ||
    getWinningLine(room.board) ||
    room.board.every(Boolean)
  ) {
    return;
  }

  const mark = room.turn;

  const nextBoard = [...room.board];
  nextBoard[index] = mark;

  const nextTurn = mark === 'X' ? 'O' : 'X';

  try {
    await runTransaction(db, async transaction => {
      const roomRef = doc(db, 'rooms', room.code);

      const snapshot = await transaction.get(roomRef);

      if (!snapshot.exists()) {
        throw new Error('Room no longer exists.');
      }

      const latest = snapshot.data();

      if (
        latest.status !== 'active' ||
        latest.turn !== mark ||
        latest.players?.[mark]?.uid !== user.uid ||
        latest.board[index] ||
        getWinningLine(latest.board) ||
        latest.board.every(Boolean)
      ) {
        throw new Error(
          'The board changed. Please try again.'
        );
      }

      transaction.update(roomRef, {
        board: nextBoard,
        turn: nextTurn,
        updatedAt: serverTimestamp()
      });
    });

  } catch (error) {
    console.error('Online move error:', error);

    setNotice(
      error.message || 'Your move could not be saved.',
      true
    );
  }
}

// ========================================
// 8. CREATE MULTIPLAYER ROOM
// ========================================

async function createRoom() {
  if (!db || !user) {
    setNotice('Firebase is not connected yet.', true);
    return;
  }

  const name = cleanName($('playerName').value);

  if (currentRoom) {
    setNotice('Leave your current room first.', true);
    return;
  }

  for (let attempt = 0; attempt < 5; attempt++) {
    const code = generateRoomCode();

    try {
      await runTransaction(db, async transaction => {
        const roomRef = doc(db, 'rooms', code);

        const snapshot = await transaction.get(roomRef);

        if (snapshot.exists()) {
          throw new Error('ROOM_CODE_COLLISION');
        }

        transaction.set(roomRef, {
          code,
          hostUid: user.uid,
          guestUid: null,

          players: {
            X: {
              uid: user.uid,
              name
            },
            O: null
          },

          board: Array(9).fill(''),
          turn: 'X',
          status: 'waiting',
          winner: null,

          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        });
      });

      $('roomCode').textContent = code;

      watchRoom(code);

      setNotice(
        `Room ${code} created successfully! Share this code with your friend.`
      );

      return;

    } catch (error) {
      console.error('Create room error:', error);

      if (
        error.message !== 'ROOM_CODE_COLLISION' ||
        attempt === 4
      ) {
        setNotice(
          error.message === 'ROOM_CODE_COLLISION'
            ? 'Could not generate a room code. Please try again.'
            : `Could not create room: ${error.message}`,
          true
        );

        return;
      }
    }
  }
}

// ========================================
// 9. JOIN MULTIPLAYER ROOM
// ========================================

async function joinRoom() {
  if (!db || !user) {
    setNotice('Firebase is not connected yet.', true);
    return;
  }

  if (currentRoom) {
    setNotice('Leave your current room first.', true);
    return;
  }

  const code = $('joinCode').value.trim().toUpperCase();

  if (!/^[A-HJ-NP-Z2-9]{6}$/.test(code)) {
    setNotice(
      'Please enter a valid 6-character room code.',
      true
    );
    return;
  }

  const name = cleanName($('playerName').value);

  try {
    await runTransaction(db, async transaction => {
      const roomRef = doc(db, 'rooms', code);

      const snapshot = await transaction.get(roomRef);

      if (!snapshot.exists()) {
        throw new Error('Room not found. Check the code.');
      }

      const room = snapshot.data();

      if (room.hostUid === user.uid) {
        throw new Error(
          'You created this room. Ask a friend to join.'
        );
      }

      if (
        room.status !== 'waiting' ||
        room.guestUid !== null
      ) {
        throw new Error(
          'This room is already full or the game has started.'
        );
      }

      transaction.update(roomRef, {
        guestUid: user.uid,

        players: {
          ...room.players,
          O: {
            uid: user.uid,
            name
          }
        },

        status: 'active',
        updatedAt: serverTimestamp()
      });
    });

    watchRoom(code);

    setNotice(`Successfully joined room ${code}!`);

  } catch (error) {
    console.error('Join room error:', error);

    setNotice(
      error.message || 'Could not join room.',
      true
    );
  }
}

// ========================================
// 10. REAL-TIME ROOM LISTENER
// ========================================

function watchRoom(code) {
  if (!db) return;

  unsubscribeRoom?.();

  const roomRef = doc(db, 'rooms', code);

  unsubscribeRoom = onSnapshot(
    roomRef,

    snapshot => {
      if (!snapshot.exists()) {
        unsubscribeRoom?.();
        unsubscribeRoom = null;
        currentRoom = null;

        setNotice(
          'This room no longer exists.',
          true
        );

        leaveRoom(false);
        return;
      }

      const room = snapshot.data();

      paintRoom(room);

      if (room.status === 'finished') {
        setNotice('Match completed!');

        loadLeaderboard();
      }
    },

    error => {
      console.error('Room listener error:', error);

      setNotice(
        `Room connection error: ${error.message}`,
        true
      );
    }
  );
}

// ========================================
// 11. LEAVE ROOM
// ========================================

function leaveRoom(showMessage = true) {
  unsubscribeRoom?.();

  unsubscribeRoom = null;
  currentRoom = null;

  localBoard = Array(9).fill('');
  localTurn = 'X';
  localFinished = false;

  $('roomCode').textContent = '------';

  paintLocal();

  if (showMessage) {
    setNotice('You left the multiplayer room.');
  }
}

// ========================================
// 12. LEADERBOARD
// ========================================

async function loadLeaderboard() {
  if (!db) return;

  const list = $('leaderboardList');

  try {
    const leaderboardQuery = query(
      collection(db, 'leaderboard'),
      orderBy('wins', 'desc'),
      limit(10)
    );

    const result = await getDocs(leaderboardQuery);

    list.replaceChildren();

    if (result.empty) {
      const li = document.createElement('li');

      li.textContent =
        'No wins recorded yet — play the first match!';

      list.append(li);
      return;
    }

    result.forEach(snapshot => {
      const data = snapshot.data();

      const li = document.createElement('li');

      const name = document.createElement('strong');

      name.textContent = data.name || 'Player';

      li.append(
        name,
        document.createTextNode(
          ` — ${Number(data.wins) || 0} wins`
        )
      );

      list.append(li);
    });

  } catch (error) {
    console.error('Leaderboard error:', error);

    list.replaceChildren();

    const li = document.createElement('li');

    li.textContent =
      'Leaderboard unavailable. Check Firestore permissions and setup.';

    list.append(li);
  }
}

// ========================================
// 13. GOOGLE ACCOUNT LINKING
// ========================================

async function linkGoogleAccount() {
  if (!auth?.currentUser) {
    setNotice('Please wait for authentication.', true);
    return;
  }

  try {
    await linkWithPopup(
      auth.currentUser,
      new GoogleAuthProvider()
    );

    setNotice('Google account linked successfully!');

  } catch (error) {
    console.error('Google linking error:', error);

    if (error.code === 'auth/credential-already-in-use') {
      setNotice(
        'This Google account is already linked to another account.',
        true
      );
    } else {
      setNotice(
        error.message || 'Could not link Google account.',
        true
      );
    }
  }
}

// ========================================
// 14. FIREBASE INITIALIZATION
// ========================================

async function start() {
  try {
    if (
      !firebaseConfig.apiKey ||
      !firebaseConfig.authDomain ||
      !firebaseConfig.projectId ||
      !firebaseConfig.appId ||
      !firebaseConfig.messagingSenderId
    ) {
      throw new Error(
        'Firebase configuration is incomplete. Check firebase-config.js.'
      );
    }

    const app = initializeApp(firebaseConfig);

    auth = getAuth(app);

    db = getFirestore(app);

    setNotice('Connecting to Firebase...');

    unsubscribeAuth = onAuthStateChanged(
      auth,

      async currentUser => {
        if (currentUser) {
          user = currentUser;

          $('accountLabel').textContent =
            currentUser.isAnonymous
              ? 'Guest player'
              : (
                  currentUser.displayName ||
                  currentUser.email ||
                  'Account'
                );

          $('linkAccount').hidden =
            !currentUser.isAnonymous;

          setNotice(
            'Connected. Create a room or join a friend.'
          );

          await loadLeaderboard();

          return;
        }

        user = null;

        $('accountLabel').textContent =
          'Signing in...';

        try {
          await signInAnonymously(auth);
        } catch (error) {
          console.error('Anonymous login error:', error);

          $('accountLabel').textContent = 'Offline';

          setNotice(
            `Authentication failed: ${error.message}`,
            true
          );
        }
      },

      error => {
        console.error('Authentication state error:', error);

        $('accountLabel').textContent = 'Offline';

        setNotice(
          `Authentication error: ${error.message}`,
          true
        );
      }
    );

  } catch (error) {
    console.error('Firebase initialization error:', error);

    $('accountLabel').textContent = 'Offline';

    setNotice(
      `Firebase connection failed: ${error.message}`,
      true
    );
  }
}

// ========================================
// 15. BUTTON EVENTS
// ========================================

$('createRoom').addEventListener(
  'click',
  createRoom
);

$('joinRoom').addEventListener(
  'click',
  joinRoom
);

$('newGame').addEventListener(
  'click',
  newLocalGame
);

$('leaveRoom').addEventListener(
  'click',
  () => leaveRoom()
);

$('linkAccount').addEventListener(
  'click',
  linkGoogleAccount
);

// Automatically convert room code to uppercase.

$('joinCode').addEventListener(
  'input',
  event => {
    event.target.value = event.target.value
      .toUpperCase()
      .replace(/[^A-HJ-NP-Z2-9]/g, '')
      .slice(0, 6);
  }
);

// ========================================
// 16. START WEBSITE
// ========================================

paintLocal();

start();
