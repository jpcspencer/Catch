// Network.js - Socket.io client and network handling

let socket = null;
let currentRoomCode = null;
let isHost = false;
let gameState = null;
let currentUsername = '';

// Initialize socket connection
function initNetwork() {
    socket = io();
    
    socket.on('connect', () => {
        console.log('Connected to server');
    });
    
    socket.on('disconnect', () => {
        console.log('Disconnected from server');
        // Keep current room code and username, just go back to room selection
        if (currentUsername) {
            showScreen('landing-page');
        } else {
            showScreen('username-screen');
        }
    });
    
    socket.on('error', (data) => {
        alert(data.message || 'An error occurred');
    });
    
    socket.on('roomCreated', (data) => {
        currentRoomCode = data.roomCode;
        isHost = data.isHost;
        document.getElementById('lobby-room-code').textContent = data.roomCode;
        showScreen('lobby-screen');
        updateLobbyControls();
    });
    
    socket.on('roomJoined', (data) => {
        currentRoomCode = data.roomCode;
        isHost = data.isHost;
        document.getElementById('lobby-room-code').textContent = data.roomCode;
        showScreen('lobby-screen');
        updateLobbyControls();
    });
    
    socket.on('gameState', (state) => {
        console.log('[gameState] Received game state update:', state);
        gameState = state;
        handleGameStateUpdate(state);
    });
}

// Set username and show room selection
function setUsername(username) {
    if (!username || username.trim() === '') {
        alert('Please enter a username');
        return;
    }
    currentUsername = username.trim();
    document.getElementById('display-username').textContent = currentUsername;
    showScreen('landing-page');
}

// Create a new room
function createRoom() {
    if (!currentUsername) {
        alert('Please enter a username first');
        showScreen('username-screen');
        return;
    }
    
    // Get selected shape from UI
    const selectedBtn = document.querySelector('.shape-btn.active');
    const shape = selectedBtn ? selectedBtn.dataset.shape : 'square';
    
    socket.emit('createRoom', { username: currentUsername, shape: shape });
}

// Join an existing room
function joinRoom(roomCode) {
    if (!currentUsername) {
        alert('Please enter a username first');
        showScreen('username-screen');
        return;
    }
    
    if (!roomCode || roomCode.length !== 6) {
        alert('Please enter a valid 6-character room code');
        return;
    }
    
    // Get selected shape from UI
    const selectedBtn = document.querySelector('.shape-btn.active');
    const shape = selectedBtn ? selectedBtn.dataset.shape : 'square';
    
    socket.emit('joinRoom', { 
        roomCode: roomCode.trim().toUpperCase(), 
        username: currentUsername,
        shape: shape
    });
}

// Start the game (host only) - make it accessible globally
function startGame() {
    console.log('startGame called', { currentRoomCode, isHost, socket: !!socket });
    if (!socket || !socket.connected) {
        alert('Not connected to server. Please refresh the page.');
        return;
    }
    if (!currentRoomCode) {
        alert('No room code. Please create or join a room.');
        return;
    }
    if (!isHost) {
        alert('Only the host can start the game.');
        return;
    }
    console.log('Starting game...');
    socket.emit('startGame', { roomCode: currentRoomCode });
}

// Send player input to server
function sendPlayerInput(direction) {
    if (currentRoomCode && gameState && gameState.gameState === 'playing') {
        socket.emit('playerInput', { 
            roomCode: currentRoomCode, 
            direction: direction 
        });
    }
}

// Add single bot - make it accessible globally
function addBot() {
    if (!socket || !socket.connected) {
        alert('Not connected to server. Please refresh the page.');
        return;
    }
    if (!currentRoomCode) {
        alert('No room code. Please create or join a room.');
        return;
    }
    if (!isHost) {
        alert('Only the host can add bots.');
        return;
    }
    socket.emit('addBot', { roomCode: currentRoomCode });
}

// Remove single bot - make it accessible globally
function removeBot() {
    if (!socket || !socket.connected) {
        alert('Not connected to server. Please refresh the page.');
        return;
    }
    if (!currentRoomCode) {
        alert('No room code. Please create or join a room.');
        return;
    }
    if (!isHost) {
        alert('Only the host can remove bots.');
        return;
    }
    socket.emit('removeBot', { roomCode: currentRoomCode });
}

// Legacy function for compatibility
function addBots(targetCount = 4) {
    addBot(); // Just add one bot instead
}

// Leave current room
function leaveRoom() {
    if (currentRoomCode && socket) {
        socket.disconnect();
        socket.connect(); // Reconnect for new room
        currentRoomCode = null;
        isHost = false;
        gameState = null;
        showScreen('landing-page');
    }
}

// Update lobby controls visibility
function updateLobbyControls() {
    if (isHost) {
        document.getElementById('start-game-btn').style.display = 'block';
        const botControls = document.getElementById('bot-controls');
        if (botControls) botControls.style.display = 'flex';
    } else {
        document.getElementById('start-game-btn').style.display = 'none';
        const botControls = document.getElementById('bot-controls');
        if (botControls) botControls.style.display = 'none';
    }
}

// Handle game state updates from server
function handleGameStateUpdate(state) {
    if (state.gameState === 'lobby') {
        updateLobby(state.players);
        updateLobbyControls();
    } else if (state.gameState === 'playing') {
        if (document.getElementById('game-screen').classList.contains('active') === false) {
            showScreen('game-screen');
            initGame(state);
        }
        updateGame(state);
    } else if (state.gameState === 'ended') {
        showEndScreen(state.players);
    }
}

// Initialize network when DOM is ready
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initNetwork);
} else {
    initNetwork();
}

