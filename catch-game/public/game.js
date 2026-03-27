// Game.js - Canvas rendering, physics, and game loop

const canvas = document.getElementById('game-canvas');
const ctx = canvas.getContext('2d');

// Canvas configuration
const CANVAS_SIZE = 600;
const PLAYER_SIZE = 30; // Size of player shapes

// Game state
let players = [];
let items = [];
let speedBoosts = [];
let traps = [];
let currentGameState = null;
let gameStartTime = null;
let lastUpdateTime = 0;
let localPlayer = null;

// Player input state - track multiple keys for diagonal movement
const keys = {};
const activeInputs = { up: false, down: false, left: false, right: false };
let isPaused = false;
let selectedShape = 'square'; // Default shape

// Trail system - store trail points for each player
const playerTrails = new Map();

// Initialize game
function initGame(state) {
    players = state.players || [];
    items = state.items || [];
    currentGameState = state;
    gameStartTime = Date.now();
    lastUpdateTime = performance.now();
    isPaused = false;
    
    // Initialize trails for all players
    players.forEach(player => {
        if (!playerTrails.has(player.id)) {
            playerTrails.set(player.id, []);
        }
    });
    
    // Start game loop
    requestAnimationFrame(gameLoop);
    
    // Setup input handlers
    setupInputHandlers();
}

// Setup keyboard input handlers
function setupInputHandlers() {
    document.addEventListener('keydown', (e) => {
        const key = e.key.toLowerCase();
        keys[key] = true;
        handleKeyDown(key);
        e.preventDefault();
    });
    
    document.addEventListener('keyup', (e) => {
        const key = e.key.toLowerCase();
        keys[key] = false;
        handleKeyUp(key);
        e.preventDefault();
    });
}

// Handle key down
function handleKeyDown(key) {
    if (key === 'escape') {
        togglePauseMenu();
        return;
    }
    
    if (isPaused || !currentGameState || currentGameState.gameState !== 'playing') return;
    
    // Handle speed boost activation
    if (key === ' ') {
        activateSpeedBoost();
        return;
    }
    
    // Update active inputs for smooth diagonal movement
    if (key === 'arrowup' || key === 'w') {
        activeInputs.up = true;
        sendPlayerInput();
    } else if (key === 'arrowdown' || key === 's') {
        activeInputs.down = true;
        sendPlayerInput();
    } else if (key === 'arrowleft' || key === 'a') {
        activeInputs.left = true;
        sendPlayerInput();
    } else if (key === 'arrowright' || key === 'd') {
        activeInputs.right = true;
        sendPlayerInput();
    }
}

// Handle key up
function handleKeyUp(key) {
    if (key === 'arrowup' || key === 'w') {
        activeInputs.up = false;
        sendPlayerInput();
    } else if (key === 'arrowdown' || key === 's') {
        activeInputs.down = false;
        sendPlayerInput();
    } else if (key === 'arrowleft' || key === 'a') {
        activeInputs.left = false;
        sendPlayerInput();
    } else if (key === 'arrowright' || key === 'd') {
        activeInputs.right = false;
        sendPlayerInput();
    }
}

// Send player input to server (continuous movement)
function sendPlayerInput() {
    if (!currentRoomCode || !currentGameState || currentGameState.gameState !== 'playing') return;
    
    // Determine velocity from active inputs
    let vx = 0, vy = 0;
    if (activeInputs.left) vx -= 1;
    if (activeInputs.right) vx += 1;
    if (activeInputs.up) vy -= 1;
    if (activeInputs.down) vy += 1;
    
    // Normalize diagonal movement
    if (vx !== 0 && vy !== 0) {
        vx *= 0.707; // 1/√2 for diagonal
        vy *= 0.707;
    }
    
    socket.emit('playerInput', {
        roomCode: currentRoomCode,
        vx: vx,
        vy: vy
    });
}

// Activate speed boost
function activateSpeedBoost() {
    if (!currentRoomCode || !currentGameState || currentGameState.gameState !== 'playing') return;
    
    socket.emit('playerInput', {
        roomCode: currentRoomCode,
        activateSpeedBoost: true
    });
}

// Update game state from server
function updateGame(state) {
    const previousItems = new Set(items.map(i => i.id));
    const newItems = new Set((state.items || []).map(i => i.id));
    
    // Check for new items (spawn sound)
    state.items.forEach(item => {
        if (!previousItems.has(item.id) && item.catchable) {
            if (typeof playSpawnSound === 'function') {
                playSpawnSound();
            }
        }
    });
    
    // Check for caught items (catch sound)
    items.forEach(oldItem => {
        if (!newItems.has(oldItem.id)) {
            if (typeof playCatchSound === 'function') {
                playCatchSound();
            }
        }
    });
    
    currentGameState = state;
    players = state.players || [];
    items = state.items || [];
    speedBoosts = state.speedBoosts || [];
    traps = state.traps || [];
    
    // Find local player (by socket ID if available)
    if (typeof socket !== 'undefined' && socket && socket.id) {
        localPlayer = players.find(p => p.id === socket.id);
    }
    
    // Update trails
    players.forEach(player => {
        if (!playerTrails.has(player.id)) {
            playerTrails.set(player.id, []);
        }
        const trail = playerTrails.get(player.id);
        trail.push({ x: player.x, y: player.y, time: Date.now() });
        
        // Keep only recent trail points (last 0.5 seconds)
        const cutoff = Date.now() - 500;
        while (trail.length > 0 && trail[0].time < cutoff) {
            trail.shift();
        }
    });
    
    // Update timer
    updateTimer(state.elapsedTime);
    
    // Update scoreboard
    updateScoreboard(players);
    
    // Update UI overlays
    updateUIOverlays();
    
    // Check if game ended
    if (state.gameState === 'ended') {
        showEndScreen(players);
    }
}

// Game loop
function gameLoop(currentTime) {
    if (!currentGameState || currentGameState.gameState !== 'playing' || isPaused) {
        if (currentGameState && currentGameState.gameState === 'playing' && !isPaused) {
            requestAnimationFrame(gameLoop);
        }
        return;
    }
    
    const deltaTime = (currentTime - lastUpdateTime) / 16.67; // Normalize to 60fps
    lastUpdateTime = currentTime;
    
    // Clear canvas
    ctx.fillStyle = '#1a1a2e';
    ctx.fillRect(0, 0, CANVAS_SIZE, CANVAS_SIZE);
    
    // Draw player trails first (behind players)
    drawTrails();
    
    // Draw traps first (behind items)
    drawTraps();
    
    // Draw speed boosts (behind items)
    drawSpeedBoosts();
    
    // Draw items
    drawItems();
    
    // Draw players
    drawPlayers();
    
    // Update UI overlays (health bar, speed boost timer) - now HTML elements outside canvas
    updateUIOverlays();
    
    // Continue loop
    requestAnimationFrame(gameLoop);
}

// Draw player trails
function drawTrails() {
    playerTrails.forEach((trail, playerId) => {
        const player = players.find(p => p.id === playerId);
        if (!player || trail.length < 2) return;
        
        ctx.strokeStyle = player.color;
        ctx.lineWidth = 3;
        ctx.globalAlpha = 0.3;
        
        ctx.beginPath();
        for (let i = 0; i < trail.length; i++) {
            const point = trail[i];
            const alpha = i / trail.length;
            ctx.globalAlpha = alpha * 0.5;
            
            if (i === 0) {
                ctx.moveTo(point.x, point.y);
            } else {
                ctx.lineTo(point.x, point.y);
            }
        }
        ctx.stroke();
        
        // Add glow effect
        ctx.shadowColor = player.color;
        ctx.shadowBlur = 10;
        ctx.stroke();
        ctx.shadowBlur = 0;
        ctx.globalAlpha = 1;
    });
}

// Draw players with different shapes
function drawPlayers() {
    players.forEach(player => {
        const x = player.x;
        const y = player.y;
        const shape = player.shape || selectedShape;
        const size = PLAYER_SIZE;
        
        ctx.save();
        ctx.translate(x, y);
        
        // Draw shape
        ctx.fillStyle = player.color;
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 2;
        
        if (shape === 'square') {
            ctx.fillRect(-size/2, -size/2, size, size);
            ctx.strokeRect(-size/2, -size/2, size, size);
        } else if (shape === 'triangle') {
            ctx.beginPath();
            ctx.moveTo(0, -size/2);
            ctx.lineTo(-size/2, size/2);
            ctx.lineTo(size/2, size/2);
            ctx.closePath();
            ctx.fill();
            ctx.stroke();
        } else if (shape === 'hexagon') {
            ctx.beginPath();
            for (let i = 0; i < 6; i++) {
                const angle = (Math.PI / 3) * i - Math.PI / 2;
                const px = Math.cos(angle) * size/2;
                const py = Math.sin(angle) * size/2;
                if (i === 0) ctx.moveTo(px, py);
                else ctx.lineTo(px, py);
            }
            ctx.closePath();
            ctx.fill();
            ctx.stroke();
        }
        
        // Add glow
        ctx.shadowColor = player.color;
        ctx.shadowBlur = 15;
        ctx.fill();
        ctx.shadowBlur = 0;
        
        ctx.restore();
        
        // Draw player name
        ctx.fillStyle = '#ffffff';
        ctx.font = '12px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(player.username.substring(0, 10), x, y - size/2 - 5);
    });
}

// Draw speed boosts (yellow electric orbs)
function drawSpeedBoosts() {
    speedBoosts.forEach(boost => {
        const x = boost.x;
        const y = boost.y;
        const radius = 14;
        
        // Electric yellow color with pulsing effect
        const pulse = Math.sin(Date.now() / 80) * 0.3 + 0.7;
        ctx.globalAlpha = pulse;
        
        // Outer glow (bright yellow)
        ctx.shadowColor = '#ffeb3b';
        ctx.shadowBlur = 25;
        ctx.fillStyle = '#ffeb3b';
        ctx.beginPath();
        ctx.arc(x, y, radius, 0, Math.PI * 2);
        ctx.fill();
        
        // Inner core (brighter yellow)
        ctx.shadowBlur = 15;
        ctx.fillStyle = '#fff59d';
        ctx.beginPath();
        ctx.arc(x, y, radius * 0.7, 0, Math.PI * 2);
        ctx.fill();
        
        ctx.shadowBlur = 0;
        ctx.globalAlpha = 1;
        
        // Electric sparkle effect
        ctx.strokeStyle = '#ffd700';
        ctx.lineWidth = 2;
        for (let i = 0; i < 8; i++) {
            const angle = (Math.PI / 4) * i + (Date.now() / 100);
            const startX = x + Math.cos(angle) * radius * 0.8;
            const startY = y + Math.sin(angle) * radius * 0.8;
            const endX = x + Math.cos(angle) * radius * 1.2;
            const endY = y + Math.sin(angle) * radius * 1.2;
            
            ctx.beginPath();
            ctx.moveTo(startX, startY);
            ctx.lineTo(endX, endY);
            ctx.stroke();
        }
    });
}

// Draw items
function drawItems() {
    items.forEach(item => {
        const x = item.x;
        const y = item.y;
        const radius = 12;
        
        if (!item.catchable) {
            // Draw warning circle (yellow outline)
            ctx.strokeStyle = '#ffbe0b';
            ctx.lineWidth = 3;
            ctx.beginPath();
            ctx.arc(x, y, radius + 5, 0, Math.PI * 2);
            ctx.stroke();
            
            // Pulsing effect for warning
            const pulse = Math.sin(Date.now() / 100) * 0.3 + 0.7;
            ctx.globalAlpha = pulse;
        }
        
        // Draw item circle
        ctx.fillStyle = '#ffffff';
        ctx.globalAlpha = 1;
        ctx.beginPath();
        ctx.arc(x, y, radius, 0, Math.PI * 2);
        ctx.fill();
        
        // Glow effect
        if (item.catchable) {
            ctx.shadowColor = '#ffffff';
            ctx.shadowBlur = 20;
            ctx.fill();
            ctx.shadowBlur = 0;
        }
    });
}

// Draw traps (red spiky orbs)
function drawTraps() {
    traps.forEach(trap => {
        const x = trap.x;
        const y = trap.y;
        const radius = 16;
        
        // Dark red/purple color with pulsing effect
        const pulse = Math.sin(Date.now() / 150) * 0.2 + 0.8;
        ctx.globalAlpha = pulse;
        
        // Outer glow (dark red)
        ctx.shadowColor = '#8b0000';
        ctx.shadowBlur = 20;
        ctx.fillStyle = '#8b0000';
        ctx.beginPath();
        ctx.arc(x, y, radius, 0, Math.PI * 2);
        ctx.fill();
        
        // Inner core (bright red)
        ctx.shadowBlur = 10;
        ctx.fillStyle = '#ff4444';
        ctx.beginPath();
        ctx.arc(x, y, radius * 0.7, 0, Math.PI * 2);
        ctx.fill();
        
        ctx.shadowBlur = 0;
        ctx.globalAlpha = 1;
        
        // Draw spikes (dangerous appearance)
        ctx.strokeStyle = '#ff0000';
        ctx.lineWidth = 2;
        for (let i = 0; i < 8; i++) {
            const angle = (Math.PI / 4) * i + (Date.now() / 200);
            const startX = x + Math.cos(angle) * radius * 0.6;
            const startY = y + Math.sin(angle) * radius * 0.6;
            const endX = x + Math.cos(angle) * radius * 1.3;
            const endY = y + Math.sin(angle) * radius * 1.3;
            
            ctx.beginPath();
            ctx.moveTo(startX, startY);
            ctx.lineTo(endX, endY);
            ctx.stroke();
        }
    });
}

// Update UI overlays (health bar, speed boost timer) - now using HTML elements
function updateUIOverlays() {
    if (!localPlayer) {
        // Hide UI elements when no local player
        const speedBoostTimer = document.getElementById('speed-boost-timer');
        if (speedBoostTimer) speedBoostTimer.style.display = 'none';
        return;
    }
    
    // Update speed boost timer (yellow, top left)
    const speedBoostTimer = document.getElementById('speed-boost-timer');
    if (speedBoostTimer) {
        if (localPlayer.speedBoostActive && localPlayer.speedBoostEndTime) {
            const remainingTime = Math.max(0, localPlayer.speedBoostEndTime - Date.now());
            const seconds = (remainingTime / 1000).toFixed(1);
            speedBoostTimer.textContent = `⚡ ${seconds}s`;
            speedBoostTimer.style.display = 'block';
        } else {
            speedBoostTimer.style.display = 'none';
        }
    }
    
    // Update health bar (bottom right)
    const maxHealth = 100;
    const health = localPlayer.health || maxHealth;
    const healthPercent = health / maxHealth;
    const healthBarFill = document.getElementById('health-bar-fill');
    
    if (healthBarFill) {
        healthBarFill.style.width = `${healthPercent * 100}%`;
        
        // Color based on health
        if (healthPercent > 0.6) {
            healthBarFill.style.backgroundColor = '#00ff88'; // Green
        } else if (healthPercent > 0.3) {
            healthBarFill.style.backgroundColor = '#ffbe0b'; // Yellow
        } else {
            healthBarFill.style.backgroundColor = '#ff006e'; // Red
        }
    }
}

// Update timer display
function updateTimer(elapsedTime) {
    const totalSeconds = 120 - Math.floor(elapsedTime / 1000);
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    const timeString = `${minutes}:${seconds.toString().padStart(2, '0')}`;
    
    document.getElementById('timer').textContent = timeString;
    
    if (totalSeconds <= 0) {
        return;
    }
}

// Update scoreboard
function updateScoreboard(players) {
    const scoreboard = document.getElementById('scoreboard');
    scoreboard.innerHTML = '';
    
    const sortedPlayers = [...players].sort((a, b) => b.score - a.score);
    
    sortedPlayers.forEach(player => {
        const scoreItem = document.createElement('div');
        scoreItem.className = 'score-item';
        
        // Show speed boost inventory for local player
        const boostInfo = (player.id === localPlayer?.id && player.speedBoosts > 0) 
            ? `<span style="color: #ffeb3b; font-size: 0.9em;">⚡${player.speedBoosts}</span>` 
            : '';
        const activeBoost = player.speedBoostActive ? '<span style="color: #ffeb3b;">⚡</span>' : '';
        
        scoreItem.innerHTML = `
            <div style="display: flex; align-items: center;">
                <div class="score-color" style="background-color: ${player.color}"></div>
                <span class="score-name">${player.username} ${activeBoost}</span>
            </div>
            <div style="display: flex; align-items: center; gap: 0.5rem;">
                ${boostInfo}
                <span style="font-weight: bold;">${player.score}</span>
            </div>
        `;
        
        scoreboard.appendChild(scoreItem);
    });
}

// Toggle pause menu
function togglePauseMenu() {
    const menu = document.getElementById('pause-menu');
    isPaused = !isPaused;
    
    if (isPaused) {
        menu.style.display = 'flex';
    } else {
        menu.style.display = 'none';
    }
}

// Show screen helper
function showScreen(screenId) {
    document.querySelectorAll('.screen').forEach(screen => {
        screen.classList.remove('active');
    });
    document.getElementById(screenId).classList.add('active');
    
    // Hide pause menu when switching screens
    document.getElementById('pause-menu').style.display = 'none';
    isPaused = false;
}

// Helper function to create shape icon
function createShapeIcon(shape, color) {
    const size = 24;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    
    ctx.fillStyle = color;
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    
    if (shape === 'square') {
        ctx.fillRect(4, 4, size - 8, size - 8);
        ctx.strokeRect(4, 4, size - 8, size - 8);
    } else if (shape === 'triangle') {
        ctx.beginPath();
        ctx.moveTo(size / 2, 4);
        ctx.lineTo(size - 4, size - 4);
        ctx.lineTo(4, size - 4);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
    } else if (shape === 'hexagon') {
        ctx.beginPath();
        const centerX = size / 2;
        const centerY = size / 2;
        const radius = size / 2 - 4;
        for (let i = 0; i < 6; i++) {
            const angle = (Math.PI / 3) * i - Math.PI / 2;
            const x = centerX + Math.cos(angle) * radius;
            const y = centerY + Math.sin(angle) * radius;
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
        }
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
    }
    
    canvas.style.verticalAlign = 'middle';
    canvas.style.marginRight = '0.75rem';
    canvas.style.display = 'inline-block';
    return canvas;
}

// Update lobby
function updateLobby(playersList) {
    const playersListDiv = document.getElementById('players-list');
    playersListDiv.innerHTML = '';
    
    playersList.forEach((player, index) => {
        const playerItem = document.createElement('div');
        playerItem.className = 'player-item';
        const botBadge = player.isBot ? '<span style="color: #888; font-size: 0.8em;"> (Bot)</span>' : '';
        const shape = player.shape || 'square';
        
        // Create shape icon using canvas
        const shapeIcon = createShapeIcon(shape, player.color);
        
        // Create text span
        const nameSpan = document.createElement('span');
        nameSpan.innerHTML = `${player.username}${botBadge}`;
        
        playerItem.appendChild(shapeIcon);
        playerItem.appendChild(nameSpan);
        playersListDiv.appendChild(playerItem);
    });
}

// Show end screen
function showEndScreen(playersList) {
    showScreen('end-screen');
    
    const sortedPlayers = [...playersList].sort((a, b) => b.score - a.score);
    const winner = sortedPlayers[0];
    
    document.getElementById('winner-announcement').textContent = 
        winner ? `${winner.username} Wins!` : 'Game Over';
    
    const finalScores = document.getElementById('final-scores');
    finalScores.innerHTML = '';
    
    sortedPlayers.forEach((player, index) => {
        const scoreItem = document.createElement('div');
        scoreItem.className = 'final-score-item';
        if (index === 0) {
            scoreItem.classList.add('winner');
        }
        const botBadge = player.isBot ? '<span style="color: #888; font-size: 0.9em;"> (Bot)</span>' : '';
        scoreItem.innerHTML = `
            <div style="display: flex; align-items: center;">
                <div class="score-color" style="background-color: ${player.color}"></div>
                <span>${player.username}${botBadge}</span>
            </div>
            <span style="font-weight: bold; font-size: 1.5rem;">${player.score}</span>
        `;
        finalScores.appendChild(scoreItem);
    });
}

// UI Event Handlers
document.addEventListener('DOMContentLoaded', () => {
    // Shape selection
    document.querySelectorAll('.shape-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            document.querySelectorAll('.shape-btn').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            selectedShape = btn.dataset.shape;
            
            // Store selected shape and send to server if in lobby
            if (currentRoomCode && socket) {
                socket.emit('setShape', { roomCode: currentRoomCode, shape: selectedShape });
            }
        });
    });
    
    // Username screen
    document.getElementById('set-username-btn').addEventListener('click', () => {
        const username = document.getElementById('username-input').value;
        setUsername(username);
    });
    
    document.getElementById('username-input').addEventListener('keypress', (e) => {
        if (e.key === 'Enter') {
            document.getElementById('set-username-btn').click();
        }
    });
    
    // Back button on username screen
    const backToHomeBtn = document.getElementById('back-to-home-btn');
    if (backToHomeBtn) {
        backToHomeBtn.addEventListener('click', () => {
            // Clear username and go back to username screen (which is already the initial screen)
            // Since there's no "home" screen before username, this can just clear the input
            document.getElementById('username-input').value = '';
        });
    }
    
    // Room selection page
    document.getElementById('create-room-btn').addEventListener('click', () => {
        createRoom();
    });
    
    document.getElementById('join-room-btn').addEventListener('click', () => {
        const roomCode = document.getElementById('room-code-input').value;
        joinRoom(roomCode);
    });
    
    document.getElementById('room-code-input').addEventListener('keypress', (e) => {
        if (e.key === 'Enter') {
            document.getElementById('join-room-btn').click();
        }
    });
    
    // Back to username button on landing page
    const backToUsernameBtn = document.getElementById('back-to-username-btn');
    if (backToUsernameBtn) {
        backToUsernameBtn.addEventListener('click', () => {
            showScreen('username-screen');
        });
    }
    
    // Lobby
    const startGameBtn = document.getElementById('start-game-btn');
    if (startGameBtn) {
        startGameBtn.addEventListener('click', (e) => {
            e.preventDefault();
            console.log('Start game button clicked');
            try {
                if (typeof window.startGame === 'function') {
                    window.startGame();
                } else if (typeof startGame === 'function') {
                    startGame();
                } else {
                    alert('Start game function not available. Please refresh the page.');
                    console.error('startGame function not found');
                }
            } catch (error) {
                console.error('Error starting game:', error);
                alert('Error starting game: ' + error.message);
            }
        });
    }
    
    const addBotBtn = document.getElementById('add-bot-btn');
    if (addBotBtn) {
        addBotBtn.addEventListener('click', (e) => {
            e.preventDefault();
            if (typeof window.addBot === 'function') {
                window.addBot();
            } else if (typeof addBot === 'function') {
                addBot();
            }
        });
    }

    const removeBotBtn = document.getElementById('remove-bot-btn');
    if (removeBotBtn) {
        removeBotBtn.addEventListener('click', (e) => {
            e.preventDefault();
            if (typeof window.removeBot === 'function') {
                window.removeBot();
            } else if (typeof removeBot === 'function') {
                removeBot();
            }
        });
    }
    
    document.getElementById('leave-room-btn').addEventListener('click', () => {
        leaveRoom();
    });
    
    // Pause menu
    document.getElementById('resume-btn').addEventListener('click', () => {
        togglePauseMenu();
    });
    
    document.getElementById('leave-game-btn').addEventListener('click', () => {
        leaveRoom();
    });
    
    document.getElementById('fullscreen-btn').addEventListener('click', () => {
        if (!document.fullscreenElement) {
            document.documentElement.requestFullscreen().catch(err => {
                alert('Error attempting to enable fullscreen: ' + err.message);
            });
        } else {
            document.exitFullscreen();
        }
    });
    
    const volumeSlider = document.getElementById('volume-slider');
    volumeSlider.addEventListener('input', (e) => {
        const volume = e.target.value;
        document.getElementById('volume-value').textContent = volume;
        if (typeof setVolume === 'function') {
            setVolume(volume);
        }
    });
    
    // End screen
    document.getElementById('play-again-btn').addEventListener('click', () => {
        location.reload();
    });
    
    document.getElementById('back-to-lobby-btn').addEventListener('click', () => {
        leaveRoom();
    });
});
