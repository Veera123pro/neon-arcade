import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.5/firebase-app.js';
import { getAuth, signInAnonymously, linkWithPopup, GoogleAuthProvider, onAuthStateChanged } from 'https://www.gstatic.com/firebasejs/10.12.5/firebase-auth.js';
import { getFirestore, collection, doc, getDoc, getDocs, limit, onSnapshot, orderBy, query, runTransaction, serverTimestamp } from 'https://www.gstatic.com/firebasejs/10.12.5/firebase-firestore.js';
import { firebaseConfig } from './firebase-config.js';

const $ = id => document.getElementById(id);
const boardEl = $('board');
const statusEl = $('status');
const noticeEl = $('notice');
const lines = [[0,1,2],[3,4,5],[6,7,8],[0,3,6],[1,4,7],[2,5,8],[0,4,8],[2,4,6]];
let auth, db, user, currentRoom = null, unsubscribeRoom = null;
let localBoard = Array(9).fill(''), localTurn = 'X', localFinished = false;

function setNotice(text, error = false) { noticeEl.textContent = text; noticeEl.classList.toggle('error', error); }
function cleanName(value) { return value.trim().replace(/[<>]/g, '').slice(0, 18) || 'Player'; }
function winningLine(board) { return lines.find(line => line.every(i => board[i] && board[i] === board[line[0]])) || null; }
function roomCode() { const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; return Array.from({length:6}, () => chars[Math.floor(Math.random()*chars.length)]).join(''); }
function showBoard(board, winnerLine = null, online = false, turn = 'X', finished = false) {
  boardEl.replaceChildren();
  board.forEach((value, i) => {
    const button = document.createElement('button');
    button.className = `cell${value === 'O' ? ' o' : ''}${winnerLine?.includes(i) ? ' win' : ''}`;
    button.textContent = value;
    button.setAttribute('role','gridcell');
    button.setAttribute('aria-label',`Cell ${i+1}${value ? ', '+value : ', empty'}`);
    button.disabled = Boolean(value) || finished || (online && (!currentRoom || currentRoom.turn !== turn || !isMyTurn(currentRoom)));
    button.addEventListener('click', () => online ? playOnline(i) : playLocal(i));
    boardEl.append(button);
  });
}
function isMyTurn(room) { return room.players?.[room.turn] === user?.uid; }
function paintRoom(room) {
  currentRoom = room;
  $('roomBadge').textContent = `ROOM ${room.code}`;
  $('roomCode').textContent = room.code;
  $('leaveRoom').hidden = false;
  const board = room.board || Array(9).fill('');
  const line = winningLine(board);
  const finished = room.status === 'finished';
  if (room.status === 'waiting') statusEl.textContent = `Room ${room.code}: waiting for a friend to join.`;
  else if (finished && room.winner) statusEl.textContent = `🎉 ${room.players?.[room.winner]?.name || 'Player'} (${room.winner}) wins!`;
  else if (finished) statusEl.textContent = '🤝 Draw game!';
  else statusEl.textContent = `${room.players?.[room.turn]?.name || 'Player'} (${room.turn})'s turn${isMyTurn(room) ? ' — your move' : ''}`;
  showBoard(board, line, true, room.turn, finished || room.status === 'waiting');
  $('scoreX').textContent = room.players?.X?.name || '—';
  $('scoreO').textContent = room.players?.O?.name || 'Waiting';
}
function paintLocal() {
  const line = winningLine(localBoard);
  if (line) { localFinished = true; statusEl.textContent = `🎉 Player ${localBoard[line[0]]} wins!`; }
  else if (localBoard.every(Boolean)) { localFinished = true; statusEl.textContent = '🤝 Draw game!'; }
  else statusEl.textContent = `Player ${localTurn}'s turn`;
  $('roomBadge').textContent = 'LOCAL GAME';
  $('leaveRoom').hidden = true;
  $('scoreX').textContent = '0'; $('scoreO').textContent = '0';
  showBoard(localBoard, line, false, localTurn, localFinished);
}
function playLocal(i) {
  if (localFinished || localBoard[i]) return;
  localBoard[i] = localTurn;
  if (!winningLine(localBoard) && !localBoard.every(Boolean)) localTurn = localTurn === 'X' ? 'O' : 'X';
  paintLocal();
}
async function playOnline(i) {
  const room = currentRoom;
  if (!room || room.status !== 'active' || !isMyTurn(room) || room.board[i]) return;
  const mark = room.turn;
  const next = [...room.board]; next[i] = mark;
  const nextTurn = mark === 'X' ? 'O' : 'X';
  try {
    await runTransaction(db, async tx => {
      const ref = doc(db, 'rooms', room.code);
      const snap = await tx.get(ref);
      if (!snap.exists()) throw new Error('Room no longer exists.');
      const latest = snap.data();
      if (latest.status !== 'active' || latest.turn !== mark || latest.players?.[mark] !== user.uid || latest.board[i]) throw new Error('The board changed. Please try again.');
      tx.update(ref, { board: next, turn: nextTurn, updatedAt: serverTimestamp() });
    });
  } catch (e) { setNotice(e.message || 'Move could not be saved.', true); }
}
async function createRoom() {
  if (!db || !user) return setNotice('Firebase is not configured yet.', true);
  const name = cleanName($('playerName').value);
  for (let attempt=0; attempt<4; attempt++) {
    const code = roomCode();
    try {
      await runTransaction(db, async tx => {
        const ref = doc(db,'rooms',code);
        if ((await tx.get(ref)).exists()) throw new Error('Please try again.');
        tx.set(ref,{code,hostUid:user.uid,guestUid:null,players:{X:{uid:user.uid,name},O:null},board:Array(9).fill(''),turn:'X',status:'waiting',winner:null,createdAt:serverTimestamp(),updatedAt:serverTimestamp()});
      });
      $('roomCode').textContent = code; watchRoom(code); setNotice(`Room ${code} created. Share the code with your friend.`); return;
    } catch (e) { if (attempt === 3) setNotice(e.message || 'Could not create room.',true); }
  }
}
async function joinRoom() {
  if (!db || !user) return setNotice('Firebase is not configured yet.',true);
  const code = $('joinCode').value.trim().toUpperCase();
  if (!/^[A-HJ-NP-Z2-9]{6}$/.test(code)) return setNotice('Enter a valid 6-character room code.',true);
  try {
    await runTransaction(db, async tx => {
      const ref = doc(db,'rooms',code); const snap = await tx.get(ref);
      if (!snap.exists()) throw new Error('Room not found. Check the code.');
      const room = snap.data();
      if (room.hostUid === user.uid) throw new Error('You created this room. Ask a friend to join.');
      if (room.status !== 'waiting' || room.guestUid) throw new Error('This room is already full or the game has started.');
      const name = cleanName($('playerName').value);
      tx.update(ref,{guestUid:user.uid,players:{...room.players,O:{uid:user.uid,name}},status:'active',updatedAt:serverTimestamp()});
    });
    watchRoom(code); setNotice(`Joined room ${code}. Good luck!`);
  } catch(e) { setNotice(e.message || 'Could not join room.',true); }
}
function watchRoom(code) {
  unsubscribeRoom?.();
  unsubscribeRoom = onSnapshot(doc(db,'rooms',code), snap => {
    if (!snap.exists()) { currentRoom=null; setNotice('This room has ended or no longer exists.',true); leaveRoom(); return; }
    paintRoom(snap.data());
  }, e => setNotice(`Room connection error: ${e.message}`,true));
}
function leaveRoom() { unsubscribeRoom?.(); unsubscribeRoom=null; currentRoom=null; localBoard=Array(9).fill('');localTurn='X';localFinished=false;paintLocal(); }
async function loadLeaderboard() {
  try {
    const q=query(collection(db,'leaderboard'),orderBy('wins','desc'),limit(10));
    const result=await getDocs(q); const list=$('leaderboardList'); list.replaceChildren();
    if(result.empty){list.innerHTML='<li>No wins recorded yet — play the first match!</li>';return;}
    result.forEach(snap=>{const data=snap.data();const li=document.createElement('li');const name=document.createElement('strong');name.textContent=data.name||'Player';li.append(name,document.createTextNode(` — ${data.wins||0} wins`));list.append(li);});
  } catch(e) { $('leaderboardList').innerHTML='<li>Leaderboard unavailable. Check Firestore setup.</li>'; }
}
async function start() {
  const configReady = firebaseConfig.apiKey !== 'PASTE_API_KEY_HERE' && firebaseConfig.messagingSenderId !== 'PASTE_MESSAGING_SENDER_ID_HERE' && firebaseConfig.appId !== 'PASTE_APP_ID_HERE';
  if (!configReady) { $('accountLabel').textContent='Firebase setup required';setNotice('Add your Firebase web app config in firebase-config.js, then enable Anonymous Authentication and create Firestore.',true);paintLocal();return; }
  try {
    const app=initializeApp(firebaseConfig);auth=getAuth(app);db=getFirestore(app);
    await signInAnonymously(auth);
    onAuthStateChanged(auth, async current => {
      if(!current)return;user=current;
      $('accountLabel').textContent=current.isAnonymous?'Guest player':(current.displayName||current.email||'Account');
      $('linkAccount').hidden=!current.isAnonymous;
      setNotice('Connected. Create a room or join a friend.');
      await loadLeaderboard();
    });
  } catch(e) { setNotice(`Firebase connection failed: ${e.message}. Check config and Authentication settings.`,true);$('accountLabel').textContent='Offline';paintLocal(); }
}
$('createRoom').addEventListener('click',createRoom);
$('joinRoom').addEventListener('click',joinRoom);
$('newGame').addEventListener('click',()=>{if(currentRoom){setNotice('Leave the room before starting a local game.');return;}localBoard=Array(9).fill('');localTurn='X';localFinished=false;paintLocal();});
$('leaveRoom').addEventListener('click',leaveRoom);
$('linkAccount').addEventListener('click',async()=>{try{await linkWithPopup(auth.currentUser,new GoogleAuthProvider());setNotice('Google account linked.');}catch(e){setNotice(e.message||'Could not link account.',true);}});
$('joinCode').addEventListener('input',e=>{e.target.value=e.target.value.toUpperCase().replace(/[^A-HJ-NP-Z2-9]/g,'').slice(0,6);});
paintLocal();start();
