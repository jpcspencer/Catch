const express = require('express');
const http = require('http');
const socketIo = require('socket.io');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = socketIo(server, {
  cors: {
    origin: "*",
    methods: ["GET", "POST"]
  }
});

// Serve static files from public directory
app.use(express.static(path.join(__dirname, '../public')));

// Game state management
const rooms = new Map();

// Game configuration
const CANVAS_SIZE = 600;
const PLAYER_SIZE = 30;
const PLAYER_SPEED = 3; // pixels per frame at 60fps
const GAME_DURATION = 120000; // 2 minutes in milliseconds
const MAX_SCORE = 15;
const ITEM_SPAWN_INTERVAL = 3500; // 3.5 seconds
const ITEM_WARNING_TIME = 500; // 0.5 seconds warning
const ITEM_SIZE = 24; // diameter
const COLLISION_DISTANCE = (PLAYER_SIZE + ITEM_SIZE) / 2;
const SPEED_BOOST_SPAWN_INTERVAL = 8000; // 8 seconds
const SPEED_BOOST_DURATION = 6000; // 6 seconds
const SPEED_BOOST_MULTIPLIER = 1.8; // 80% speed increase
const MAX_HEALTH = 100;
const TRAP_SPAWN_INTERVAL = 10000; // 10 seconds
const TRAP_DAMAGE = 10;
const TRAP_SLOW_DURATION = 3000; // 3 seconds
const TRAP_SLOW_MULTIPLIER = 0.5; // 50% speed reduction

// Orb expiration times (in milliseconds)
const SPEED_BOOST_EXPIRATION = 8000; // 8 seconds - expires quickest
const TRAP_EXPIRATION = 15000; // 15 seconds
const ITEM_EXPIRATION = 20000; // 20 seconds - expires slowest

// Player colors
const PLAYER_COLORS = ['#00d4ff', '#ff006e', '#00ff88', '#ffbe0b', '#8338ec', '#ff5400'];

// Generate random room code
function generateRoomCode() {
  return Math.random().toString(36).substring(2, 8).toUpperCase();
}

// Get random position avoiding occupied areas
function getRandomPosition(occupiedAreas) {
  const margin = PLAYER_SIZE;
  let attempts = 0;
  
  while (attempts < 100) {
    const x = margin + Math.random() * (CANVAS_SIZE - margin * 2);
    const y = margin + Math.random() * (CANVAS_SIZE - margin * 2);
    
    // Check if position is far enough from occupied areas
    const tooClose = occupiedAreas.some(area => {
      const dx = x - area.x;
      const dy = y - area.y;
      const dist = Math.sqrt(dx * dx + dy * dy);
      return dist < (PLAYER_SIZE + margin);
    });
    
    if (!tooClose) {
      return { x, y };
    }
    
    attempts++;
  }
  
  // Fallback: return center if no good position found
  return { x: CANVAS_SIZE / 2, y: CANVAS_SIZE / 2 };
}

// Game room class
class GameRoom {
  constructor(roomCode, hostId) {
    this.roomCode = roomCode;
    this.hostId = hostId;
    this.players = new Map();
    this.bots = new Map(); // Bot players (no socket)
    this.items = [];
    this.speedBoosts = []; // Speed boost power-ups
    this.traps = []; // Traps that damage and slow players
    this.gameState = 'lobby'; // lobby, playing, ended
    this.startTime = null;
    this.itemsSpawned = 0;
    this.speedBoostSpawningStarted = false;
    this.trapSpawningStarted = false;
    this.itemSpawnTimer = null;
    this.speedBoostSpawnTimer = null;
    this.trapSpawnTimer = null;
    this.gameLoopTimer = null;
    this.botMoveTimer = null;
  }

  addPlayer(socketId, username, shape = 'square') {
    if (this.players.size + this.bots.size >= 6) return false;
    
    const colorIndex = this.players.size + this.bots.size;
    
    // Get occupied positions
    const occupied = [];
    this.players.forEach(p => occupied.push({ x: p.x, y: p.y }));
    this.bots.forEach(b => occupied.push({ x: b.x, y: b.y }));
    
    const pos = getRandomPosition(occupied);
    
    const player = {
      id: socketId,
      username: username || `Player ${colorIndex + 1}`,
      x: pos.x,
      y: pos.y,
      vx: 0,
      vy: 0,
      color: PLAYER_COLORS[colorIndex],
      score: 0,
      shape: shape,
      isBot: false,
      speedBoosts: 0, // Inventory of speed boosts
      speedBoostActive: false,
      speedBoostEndTime: 0
    };
    
    this.players.set(socketId, player);
    return true;
  }

  addBot() {
    if (this.players.size + this.bots.size >= 6) return false;
    if (this.gameState !== 'lobby') return false;
    
    const colorIndex = this.players.size + this.bots.size;
    const botId = `bot_${Date.now()}_${Math.random()}`;
    
    // Get occupied positions
    const occupied = [];
    this.players.forEach(p => occupied.push({ x: p.x, y: p.y }));
    this.bots.forEach(b => occupied.push({ x: b.x, y: b.y }));
    
    const pos = getRandomPosition(occupied);
    
    const bot = {
      id: botId,
      username: `Bot ${this.bots.size + 1}`,
      x: pos.x,
      y: pos.y,
      vx: 0,
      vy: 0,
      color: PLAYER_COLORS[colorIndex],
      score: 0,
      shape: ['square', 'triangle', 'hexagon'][Math.floor(Math.random() * 3)],
      isBot: true,
      speedBoosts: 0,
      speedBoostActive: false,
      speedBoostEndTime: 0,
      health: MAX_HEALTH,
      trapSlowActive: false,
      trapSlowEndTime: 0
    };
    
    this.bots.set(botId, bot);
    return true;
  }

  addBotsToFill(targetCount = 4) {
    const currentTotal = this.players.size + this.bots.size;
    const needed = Math.min(targetCount - currentTotal, 6 - currentTotal);
    
    for (let i = 0; i < needed; i++) {
      if (!this.addBot()) break;
    }
    
    return this.players.size + this.bots.size;
  }

  removeBot() {
    if (this.bots.size === 0) return false;
    if (this.gameState !== 'lobby') return false;
    
    // Remove the last bot
    const botIds = Array.from(this.bots.keys());
    const lastBotId = botIds[botIds.length - 1];
    this.bots.delete(lastBotId);
    return true;
  }

  removePlayer(socketId) {
    this.players.delete(socketId);
    if (this.players.size === 0) {
      this.cleanup();
      return true; // Room should be deleted
    }
    // Transfer host if needed
    if (socketId === this.hostId && this.players.size > 0) {
      this.hostId = Array.from(this.players.keys())[0];
    }
    return false;
  }

  startGame() {
    if (this.players.size + this.bots.size < 1) return false;
    
    this.gameState = 'playing';
    this.startTime = Date.now();
    this.items = [];
    this.itemsSpawned = 0; // Track number of items spawned for timed spawns
    this.speedBoosts = [];
    this.traps = [];
    
    // Reset player positions (spread them out)
    const occupied = [];
    // Reset human players
    this.players.forEach((player, id) => {
      const pos = getRandomPosition(occupied);
      player.x = pos.x;
      player.y = pos.y;
      player.score = 0;
      player.vx = 0;
      player.vy = 0;
      occupied.push(pos);
    });
    // Reset bot players
    this.bots.forEach((bot, id) => {
      const pos = getRandomPosition(occupied);
      bot.x = pos.x;
      bot.y = pos.y;
      bot.score = 0;
      bot.vx = 0;
      bot.vy = 0;
      occupied.push(pos);
    });
    
    // Start item spawning (always start with items)
    this.scheduleNextItemSpawn();
    
    // Don't start speed boost/trap spawning yet - they'll start after certain item counts
    
    // Start game loop (60fps = ~16ms per frame)
    this.startGameLoop();
    
    // Start bot AI loop
    this.startBotAI();
    
    return true;
  }

  startBotAI() {
    if (this.botMoveTimer) return;
    
    // Bots move every ~300ms (less frequent than game loop for smoother gameplay)
    this.botMoveTimer = setInterval(() => {
      if (this.gameState !== 'playing') return;
      this.updateBotAI();
    }, 300);
  }

  updateBotAI() {
    this.bots.forEach((bot, botId) => {
      // Find nearest catchable item
      let nearestItem = null;
      let minDistance = Infinity;
      
      this.items.forEach(item => {
        if (!item.catchable) return;
        
        const dx = item.x - bot.x;
        const dy = item.y - bot.y;
        const distance = Math.sqrt(dx * dx + dy * dy);
        
        if (distance < minDistance) {
          minDistance = distance;
          nearestItem = item;
        }
      });
      
      // Move toward nearest item, or random direction if no items
      let vx = 0, vy = 0;
      
      if (nearestItem) {
        // Move toward item (normalized direction)
        const dx = nearestItem.x - bot.x;
        const dy = nearestItem.y - bot.y;
        const distance = Math.sqrt(dx * dx + dy * dy);
        
        if (distance > 0) {
          vx = dx / distance;
          vy = dy / distance;
        }
      } else {
        // Random movement if no items (occasionally change direction)
        if (Math.random() < 0.1) {
          const angle = Math.random() * Math.PI * 2;
          vx = Math.cos(angle);
          vy = Math.sin(angle);
        } else {
          // Keep current direction or stop
          if (bot.vx === 0 && bot.vy === 0) {
            const angle = Math.random() * Math.PI * 2;
            vx = Math.cos(angle);
            vy = Math.sin(angle);
          } else {
            vx = bot.vx;
            vy = bot.vy;
          }
        }
      }
      
      bot.vx = vx;
      bot.vy = vy;
    });
  }

  scheduleNextItemSpawn() {
    if (this.gameState !== 'playing') return;
    
    this.itemSpawnTimer = setTimeout(() => {
      this.spawnItem();
      this.scheduleNextItemSpawn();
    }, ITEM_SPAWN_INTERVAL);
  }

  scheduleNextSpeedBoostSpawn() {
    if (this.gameState !== 'playing') return;
    
    this.speedBoostSpawnTimer = setTimeout(() => {
      this.spawnSpeedBoost();
      this.scheduleNextSpeedBoostSpawn();
    }, SPEED_BOOST_SPAWN_INTERVAL);
  }

  spawnSpeedBoost() {
    if (this.gameState !== 'playing') return;
    
    // Get all occupied areas
    const occupied = [];
    this.players.forEach(player => {
      occupied.push({ x: player.x, y: player.y });
    });
    this.bots.forEach(bot => {
      occupied.push({ x: bot.x, y: bot.y });
    });
    this.items.forEach(item => {
      occupied.push({ x: item.x, y: item.y });
    });
    this.speedBoosts.forEach(boost => {
      occupied.push({ x: boost.x, y: boost.y });
    });
    
    const pos = getRandomPosition(occupied);
    if (!pos) return;
    
    const speedBoost = {
      id: Date.now() + Math.random(),
      x: pos.x,
      y: pos.y,
      type: 'speedBoost',
      spawnTime: Date.now()
    };
    
    this.speedBoosts.push(speedBoost);
  }

  scheduleNextTrapSpawn() {
    if (this.gameState !== 'playing') return;
    
    this.trapSpawnTimer = setTimeout(() => {
      this.spawnTrap();
      this.scheduleNextTrapSpawn();
    }, TRAP_SPAWN_INTERVAL);
  }

  spawnTrap() {
    if (this.gameState !== 'playing') return;
    
    // Get all occupied areas
    const occupied = [];
    this.players.forEach(player => {
      occupied.push({ x: player.x, y: player.y });
    });
    this.bots.forEach(bot => {
      occupied.push({ x: bot.x, y: bot.y });
    });
    this.items.forEach(item => {
      occupied.push({ x: item.x, y: item.y });
    });
    this.speedBoosts.forEach(boost => {
      occupied.push({ x: boost.x, y: boost.y });
    });
    this.traps.forEach(trap => {
      occupied.push({ x: trap.x, y: trap.y });
    });
    
    const pos = getRandomPosition(occupied);
    if (!pos) return;
    
    const trap = {
      id: Date.now() + Math.random(),
      x: pos.x,
      y: pos.y,
      type: 'trap',
      spawnTime: Date.now()
    };
    
    this.traps.push(trap);
  }

  spawnItem() {
    if (this.gameState !== 'playing') return;
    
    // Get all occupied cells (players + bots + existing items)
    const occupied = [];
    this.players.forEach(player => {
      occupied.push({ x: player.x, y: player.y });
    });
    this.bots.forEach(bot => {
      occupied.push({ x: bot.x, y: bot.y });
    });
    this.items.forEach(item => {
      occupied.push({ x: item.x, y: item.y });
    });
    
    const pos = getRandomPosition(occupied);
    if (!pos) return; // No space for new item
    
    const item = {
      id: Date.now() + Math.random(),
      x: pos.x,
      y: pos.y,
      catchable: false,
      spawnTime: Date.now()
    };
    
    this.items.push(item);
    this.itemsSpawned++; // Increment item counter
    
    // Start speed boost spawning after 2 items
    if (this.itemsSpawned === 2 && !this.speedBoostSpawningStarted) {
      this.speedBoostSpawningStarted = true;
      this.scheduleNextSpeedBoostSpawn();
    }
    
    // Start trap spawning after 4 items
    if (this.itemsSpawned === 4 && !this.trapSpawningStarted) {
      this.trapSpawningStarted = true;
      this.scheduleNextTrapSpawn();
    }
    
    // Make item catchable after warning time
    setTimeout(() => {
      if (this.gameState === 'playing') {
        const itemIndex = this.items.findIndex(i => i.id === item.id);
        if (itemIndex !== -1) {
          this.items[itemIndex].catchable = true;
        }
      }
    }, ITEM_WARNING_TIME);
  }

  startGameLoop() {
    if (this.gameLoopTimer) return;
    
    const updateInterval = 1000 / 60; // 60fps
    this.gameLoopTimer = setInterval(() => {
      this.update();
    }, updateInterval);
  }

  update() {
    if (this.gameState !== 'playing') return;
    
    const currentTime = Date.now();
    
    // Update player positions (continuous movement) with speed boost
    this.players.forEach(player => {
      // Check if speed boost expired
      if (player.speedBoostActive && currentTime >= player.speedBoostEndTime) {
        player.speedBoostActive = false;
        player.speedBoostEndTime = 0;
      }
      
      // Check if trap slow expired
      if (player.trapSlowActive && currentTime >= player.trapSlowEndTime) {
        player.trapSlowActive = false;
        player.trapSlowEndTime = 0;
      }
      
      // Calculate speed with boost and slow multipliers
      let speed = PLAYER_SPEED;
      if (player.speedBoostActive) speed *= SPEED_BOOST_MULTIPLIER;
      if (player.trapSlowActive) speed *= TRAP_SLOW_MULTIPLIER;
      let newX = player.x + (player.vx * speed);
      let newY = player.y + (player.vy * speed);
      
      // Clamp to canvas bounds and zero velocity if hitting boundary
      const minX = PLAYER_SIZE/2;
      const maxX = CANVAS_SIZE - PLAYER_SIZE/2;
      const minY = PLAYER_SIZE/2;
      const maxY = CANVAS_SIZE - PLAYER_SIZE/2;
      
      if (newX <= minX) {
        newX = minX;
        if (player.vx < 0) player.vx = 0;
      } else if (newX >= maxX) {
        newX = maxX;
        if (player.vx > 0) player.vx = 0;
      }
      
      if (newY <= minY) {
        newY = minY;
        if (player.vy < 0) player.vy = 0;
      } else if (newY >= maxY) {
        newY = maxY;
        if (player.vy > 0) player.vy = 0;
      }
      
      player.x = newX;
      player.y = newY;
    });
    
    // Update bot positions (continuous movement)
    this.bots.forEach(bot => {
      // Check if speed boost expired
      if (bot.speedBoostActive && currentTime >= bot.speedBoostEndTime) {
        bot.speedBoostActive = false;
        bot.speedBoostEndTime = 0;
      }
      
      // Check if trap slow expired
      if (bot.trapSlowActive && currentTime >= bot.trapSlowEndTime) {
        bot.trapSlowActive = false;
        bot.trapSlowEndTime = 0;
      }
      
      // Calculate speed with boost and slow multipliers
      let speed = PLAYER_SPEED;
      if (bot.speedBoostActive) speed *= SPEED_BOOST_MULTIPLIER;
      if (bot.trapSlowActive) speed *= TRAP_SLOW_MULTIPLIER;
      let newX = bot.x + (bot.vx * speed);
      let newY = bot.y + (bot.vy * speed);
      
      // Clamp to canvas bounds and zero velocity if hitting boundary
      const minX = PLAYER_SIZE/2;
      const maxX = CANVAS_SIZE - PLAYER_SIZE/2;
      const minY = PLAYER_SIZE/2;
      const maxY = CANVAS_SIZE - PLAYER_SIZE/2;
      
      if (newX <= minX) {
        newX = minX;
        if (bot.vx < 0) bot.vx = 0;
      } else if (newX >= maxX) {
        newX = maxX;
        if (bot.vx > 0) bot.vx = 0;
      }
      
      if (newY <= minY) {
        newY = minY;
        if (bot.vy < 0) bot.vy = 0;
      } else if (newY >= maxY) {
        newY = maxY;
        if (bot.vy > 0) bot.vy = 0;
      }
      
      bot.x = newX;
      bot.y = newY;
    });
    
    // Check item collisions (circular collision detection)
    this.items = this.items.filter(item => {
      // Remove expired items
      if (item.spawnTime && (currentTime - item.spawnTime) > ITEM_EXPIRATION) {
        return false;
      }
      if (!item.catchable) return true;
      
      // Check collision with players
      for (const [playerId, player] of this.players) {
        const dx = player.x - item.x;
        const dy = player.y - item.y;
        const distance = Math.sqrt(dx * dx + dy * dy);
        
        if (distance < COLLISION_DISTANCE) {
          player.score++;
          
          if (player.score >= MAX_SCORE || Date.now() - this.startTime >= GAME_DURATION) {
            this.endGame();
          }
          
          return false; // Remove item
        }
      }
      
      // Check collision with bots
      for (const [botId, bot] of this.bots) {
        const dx = bot.x - item.x;
        const dy = bot.y - item.y;
        const distance = Math.sqrt(dx * dx + dy * dy);
        
        if (distance < COLLISION_DISTANCE) {
          bot.score++;
          
          if (bot.score >= MAX_SCORE || Date.now() - this.startTime >= GAME_DURATION) {
            this.endGame();
          }
          
          return false; // Remove item
        }
      }
      return true;
    });
    
    // Check speed boost collisions
    this.speedBoosts = this.speedBoosts.filter(boost => {
      // Remove expired speed boosts
      if (boost.spawnTime && (currentTime - boost.spawnTime) > SPEED_BOOST_EXPIRATION) {
        return false;
      }
      // Check collision with players
      for (const [playerId, player] of this.players) {
        const dx = player.x - boost.x;
        const dy = player.y - boost.y;
        const distance = Math.sqrt(dx * dx + dy * dy);
        
        if (distance < COLLISION_DISTANCE) {
          player.speedBoosts++;
          return false; // Remove speed boost
        }
      }
      
      // Check collision with bots
      for (const [botId, bot] of this.bots) {
        const dx = bot.x - boost.x;
        const dy = bot.y - boost.y;
        const distance = Math.sqrt(dx * dx + dy * dy);
        
        if (distance < COLLISION_DISTANCE) {
          bot.speedBoosts++;
          return false; // Remove speed boost
        }
      }
      return true;
    });
    
    // Check trap collisions
    for (let i = this.traps.length - 1; i >= 0; i--) {
      const trap = this.traps[i];
      
      // Remove expired traps
      if (trap.spawnTime && (currentTime - trap.spawnTime) > TRAP_EXPIRATION) {
        this.traps.splice(i, 1);
        continue;
      }
      
      // Check collision with players
      for (const [playerId, player] of this.players) {
        const dx = player.x - trap.x;
        const dy = player.y - trap.y;
        const distance = Math.sqrt(dx * dx + dy * dy);
        
        if (distance < COLLISION_DISTANCE) {
          // Apply damage and slow
          player.health = Math.max(0, player.health - TRAP_DAMAGE);
          player.trapSlowActive = true;
          player.trapSlowEndTime = Date.now() + TRAP_SLOW_DURATION;
          
          // Remove trap
          this.traps.splice(i, 1);
          
          // Check if player died
          if (player.health <= 0) {
            // Respawn player (reset position)
            const occupied = [];
            this.players.forEach(p => {
              if (p.id !== playerId) occupied.push({ x: p.x, y: p.y });
            });
            this.bots.forEach(b => occupied.push({ x: b.x, y: b.y }));
            const pos = getRandomPosition(occupied);
            if (pos) {
              player.x = pos.x;
              player.y = pos.y;
              player.health = MAX_HEALTH;
            }
          }
          break;
        }
      }
      
      // Check collision with bots (only if trap still exists)
      if (i < this.traps.length && this.traps[i].id === trap.id) {
        for (const [botId, bot] of this.bots) {
          const dx = bot.x - trap.x;
          const dy = bot.y - trap.y;
          const distance = Math.sqrt(dx * dx + dy * dy);
          
          if (distance < COLLISION_DISTANCE) {
            // Apply damage and slow
            bot.health = Math.max(0, bot.health - TRAP_DAMAGE);
            bot.trapSlowActive = true;
            bot.trapSlowEndTime = Date.now() + TRAP_SLOW_DURATION;
            
            // Remove trap
            this.traps.splice(i, 1);
            
            // Check if bot died
            if (bot.health <= 0) {
              const occupied = [];
              this.players.forEach(p => occupied.push({ x: p.x, y: p.y }));
              this.bots.forEach(b => {
                if (b.id !== botId) occupied.push({ x: b.x, y: b.y });
              });
              const pos = getRandomPosition(occupied);
              if (pos) {
                bot.x = pos.x;
                bot.y = pos.y;
                bot.health = MAX_HEALTH;
              }
            }
            break;
          }
        }
      }
    }
    
    // Check time limit
    if (Date.now() - this.startTime >= GAME_DURATION) {
      this.endGame();
    }
    
    // Emit game state to all players in room
    this.emitGameState();
  }

  handlePlayerInput(socketId, input) {
    const player = this.players.get(socketId);
    if (!player || this.gameState !== 'playing') return;
    
    // Handle speed boost activation
    if (input.activateSpeedBoost) {
      if (player.speedBoosts > 0 && !player.speedBoostActive) {
        player.speedBoosts--;
        player.speedBoostActive = true;
        player.speedBoostEndTime = Date.now() + SPEED_BOOST_DURATION;
      }
      return;
    }
    
    // Accept velocity directly (for fluid movement)
    if (input.vx !== undefined && input.vy !== undefined) {
      player.vx = input.vx;
      player.vy = input.vy;
    }
    // Fallback: accept direction for backwards compatibility
    else if (input.direction) {
      let vx = 0, vy = 0;
      if (input.direction === 'up') vy = -1;
      else if (input.direction === 'down') vy = 1;
      else if (input.direction === 'left') vx = -1;
      else if (input.direction === 'right') vx = 1;
      
      // Normalize diagonal movement
      if (vx !== 0 && vy !== 0) {
        vx *= 0.707;
        vy *= 0.707;
      }
      
      player.vx = vx;
      player.vy = vy;
    }
  }

  emitGameState() {
    // Combine players and bots for client
    const allPlayers = [
      ...Array.from(this.players.values()),
      ...Array.from(this.bots.values())
    ];
    
    const gameState = {
      players: allPlayers,
      items: this.items,
      speedBoosts: this.speedBoosts || [],
      traps: this.traps || [],
      gameState: this.gameState,
      elapsedTime: this.startTime ? Date.now() - this.startTime : 0,
      roomCode: this.roomCode
    };
    
    io.to(this.roomCode).emit('gameState', gameState);
  }

  endGame() {
    this.gameState = 'ended';
    if (this.itemSpawnTimer) {
      clearTimeout(this.itemSpawnTimer);
      this.itemSpawnTimer = null;
    }
    if (this.speedBoostSpawnTimer) {
      clearTimeout(this.speedBoostSpawnTimer);
      this.speedBoostSpawnTimer = null;
    }
    if (this.trapSpawnTimer) {
      clearTimeout(this.trapSpawnTimer);
      this.trapSpawnTimer = null;
    }
    if (this.gameLoopTimer) {
      clearInterval(this.gameLoopTimer);
      this.gameLoopTimer = null;
    }
    if (this.botMoveTimer) {
      clearInterval(this.botMoveTimer);
      this.botMoveTimer = null;
    }
    this.emitGameState();
  }

  cleanup() {
    if (this.itemSpawnTimer) clearTimeout(this.itemSpawnTimer);
    if (this.speedBoostSpawnTimer) clearTimeout(this.speedBoostSpawnTimer);
    if (this.trapSpawnTimer) clearTimeout(this.trapSpawnTimer);
    if (this.gameLoopTimer) clearInterval(this.gameLoopTimer);
    if (this.botMoveTimer) clearInterval(this.botMoveTimer);
    this.itemsSpawned = 0;
    this.speedBoostSpawningStarted = false;
    this.trapSpawningStarted = false;
  }
}

// Socket.io connection handling
io.on('connection', (socket) => {
  console.log('Client connected:', socket.id);
  
  socket.on('createRoom', ({ username, shape }) => {
    const roomCode = generateRoomCode();
    const room = new GameRoom(roomCode, socket.id);
    room.addPlayer(socket.id, username, shape || 'square');
    rooms.set(roomCode, room);
    
    socket.join(roomCode);
    socket.emit('roomCreated', { roomCode, isHost: true });
    socket.emit('gameState', {
      players: [...Array.from(room.players.values()), ...Array.from(room.bots.values())],
      items: [],
      gameState: 'lobby',
      elapsedTime: 0,
      roomCode: roomCode
    });

    console.log(`Room ${roomCode} created by ${socket.id}`);
  });
  
  socket.on('joinRoom', ({ roomCode, username, shape }) => {
    const room = rooms.get(roomCode);
    if (!room) {
      socket.emit('error', { message: 'Room not found' });
      return;
    }
    
    if (room.gameState !== 'lobby') {
      socket.emit('error', { message: 'Game already in progress' });
      return;
    }
    
    if (room.players.size >= 6) {
      socket.emit('error', { message: 'Room is full' });
      return;
    }
    
    if (room.addPlayer(socket.id, username, shape || 'square')) {
      socket.join(roomCode);
      socket.emit('roomJoined', { roomCode, isHost: socket.id === room.hostId });
      
      // Notify all players in room
      io.to(roomCode).emit('gameState', {
        players: [...Array.from(room.players.values()), ...Array.from(room.bots.values())],
        items: [],
        gameState: 'lobby',
        elapsedTime: 0,
        roomCode: roomCode
      });
      
      console.log(`${socket.id} joined room ${roomCode}`);
    }
  });
  
  socket.on('setShape', ({ roomCode, shape }) => {
    const room = rooms.get(roomCode);
    const player = room ? room.players.get(socket.id) : null;
    if (player && ['square', 'triangle', 'hexagon'].includes(shape)) {
      player.shape = shape;
      // Notify all players in room
      io.to(roomCode).emit('gameState', {
        players: [...Array.from(room.players.values()), ...Array.from(room.bots.values())],
        items: room.items || [],
        gameState: room.gameState,
        elapsedTime: room.startTime ? Date.now() - room.startTime : 0,
        roomCode: roomCode
      });
    }
  });
  
  socket.on('addBots', ({ roomCode, targetCount }) => {
    console.log(`[addBots] Received request for room ${roomCode} from socket ${socket.id}, targetCount: ${targetCount || 4}`);
    const room = rooms.get(roomCode);
    if (!room) {
      console.log(`[addBots] Room ${roomCode} not found`);
      socket.emit('error', { message: 'Room not found' });
      return;
    }
    if (socket.id !== room.hostId) {
      console.log(`[addBots] Not authorized - socket ${socket.id} is not host ${room.hostId}`);
      socket.emit('error', { message: 'Not authorized' });
      return;
    }
    
    if (room.gameState !== 'lobby') {
      console.log(`[addBots] Game state is ${room.gameState}, cannot add bots`);
      socket.emit('error', { message: 'Cannot add bots during game' });
      return;
    }
    
    const newCount = room.addBotsToFill(targetCount || 4);
    console.log(`[addBots] Bots added to room ${roomCode}, total players: ${newCount}`);
    
    // Emit updated game state
    io.to(roomCode).emit('gameState', {
      players: [...Array.from(room.players.values()), ...Array.from(room.bots.values())],
      items: [],
      gameState: 'lobby',
      elapsedTime: 0,
      roomCode: roomCode
    });
  });

  socket.on('addBot', ({ roomCode }) => {
    const room = rooms.get(roomCode);
    if (!room) {
      socket.emit('error', { message: 'Room not found' });
      return;
    }
    if (socket.id !== room.hostId) {
      socket.emit('error', { message: 'Not authorized' });
      return;
    }
    if (room.gameState !== 'lobby') {
      socket.emit('error', { message: 'Cannot add bots during game' });
      return;
    }
    
    const success = room.addBot();
    if (success) {
      io.to(roomCode).emit('gameState', {
        players: [...Array.from(room.players.values()), ...Array.from(room.bots.values())],
        items: [],
        gameState: 'lobby',
        elapsedTime: 0,
        roomCode: roomCode
      });
    }
  });

  socket.on('removeBot', ({ roomCode }) => {
    const room = rooms.get(roomCode);
    if (!room) {
      socket.emit('error', { message: 'Room not found' });
      return;
    }
    if (socket.id !== room.hostId) {
      socket.emit('error', { message: 'Not authorized' });
      return;
    }
    if (room.gameState !== 'lobby') {
      socket.emit('error', { message: 'Cannot remove bots during game' });
      return;
    }
    
    const success = room.removeBot();
    if (success) {
      io.to(roomCode).emit('gameState', {
        players: [...Array.from(room.players.values()), ...Array.from(room.bots.values())],
        items: [],
        gameState: 'lobby',
        elapsedTime: 0,
        roomCode: roomCode
      });
    }
  });
  
  socket.on('startGame', ({ roomCode }) => {
    console.log(`[startGame] Received request for room ${roomCode} from socket ${socket.id}`);
    const room = rooms.get(roomCode);
    if (!room) {
      console.log(`[startGame] Room ${roomCode} not found`);
      socket.emit('error', { message: 'Room not found' });
      return;
    }
    if (socket.id !== room.hostId) {
      console.log(`[startGame] Not authorized - socket ${socket.id} is not host ${room.hostId}`);
      socket.emit('error', { message: 'Not authorized' });
      return;
    }
    
    console.log(`[startGame] Attempting to start game in room ${roomCode}`);
    if (room.startGame()) {
      console.log(`[startGame] Game started successfully in room ${roomCode}`);
    } else {
      console.log(`[startGame] Failed to start game in room ${roomCode} - room.startGame() returned false`);
    }
  });
  
  socket.on('playerInput', ({ roomCode, vx, vy, direction, activateSpeedBoost }) => {
    const room = rooms.get(roomCode);
    if (room) {
      room.handlePlayerInput(socket.id, { vx, vy, direction, activateSpeedBoost });
    }
  });
  
  socket.on('disconnect', () => {
    console.log('Client disconnected:', socket.id);
    
    // Find and remove player from rooms
    for (const [roomCode, room] of rooms.entries()) {
      if (room.players.has(socket.id)) {
        const shouldDelete = room.removePlayer(socket.id);
        if (shouldDelete) {
          rooms.delete(roomCode);
          console.log(`Room ${roomCode} deleted`);
        } else {
          // Notify remaining players
          io.to(roomCode).emit('gameState', {
            players: Array.from(room.players.values()),
            items: room.items,
            gameState: room.gameState,
            elapsedTime: room.startTime ? Date.now() - room.startTime : 0,
            roomCode: roomCode
          });
        }
        break;
      }
    }
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`Catch game server running on http://localhost:${PORT}`);
});

