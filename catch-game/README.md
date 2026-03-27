# Catch - Real-time Multiplayer Browser Game

A fast-paced multiplayer game where players compete to collect items on a grid-based arena.

## Features

- **Real-time multiplayer** - Play with 2-6 players in the same room
- **Grid-based movement** - Smooth movement with momentum physics
- **Competitive gameplay** - First to 15 points or highest score after 2 minutes wins
- **Room system** - Create or join rooms with 6-character codes
- **Live scoreboard** - Track scores in real-time

## Installation

1. Install dependencies:
```bash
npm install
```

2. Start the server:
```bash
npm start
```

3. Open your browser and navigate to:
```
http://localhost:3000
```

## How to Play

1. **Enter a username** on the landing page
2. **Create a room** or **join an existing room** with a 6-character room code
3. Wait for at least 2 players to join
4. The host clicks **"Start Game"** to begin
5. Use **Arrow Keys** or **WASD** to move your player
6. Collect items (white glowing circles) to score points
7. First player to reach 15 points, or highest score after 2 minutes, wins!

## Game Mechanics

- **Movement**: Players slide 1-2 grid cells when pressing movement keys (momentum physics)
- **Items**: Spawn every 3.5 seconds on empty grid cells
- **Warning**: Yellow circle outline appears 0.5 seconds before an item becomes catchable
- **Collision**: First player to reach an item claims it and gains 1 point
- **Win Condition**: Game ends when a player reaches 15 points OR after 2 minutes (highest score wins)

## Technical Details

- **Server**: Node.js + Express + Socket.io
- **Client**: HTML5 Canvas + Vanilla JavaScript
- **Game Loop**: 60fps server updates with client-side rendering
- **Grid**: 15x15 cells (40px each) = 600x600px canvas

## Development

The game consists of:
- `server/server.js` - Game server with room management and game state
- `public/index.html` - Main HTML with all screens (landing, lobby, game, end)
- `public/game.js` - Canvas rendering, physics, and game loop
- `public/network.js` - Socket.io client and network communication
- `public/style.css` - Dark theme styling

## Notes

- Server is authoritative for game state (prevents cheating)
- Client-side prediction for smooth movement
- Handles player disconnections gracefully
- Room codes are 6-character alphanumeric (uppercase)

