// Sounds.js - Audio management and sound effects

let audioContext = null;
let masterVolume = 0.5;

// Initialize audio context
function initAudio() {
    try {
        audioContext = new (window.AudioContext || window.webkitAudioContext)();
    } catch (e) {
        console.warn('Web Audio API not supported:', e);
    }
}

// Set master volume (0-1)
function setVolume(volume) {
    masterVolume = Math.max(0, Math.min(1, volume / 100));
}

// Play a tone
function playTone(frequency, duration, type = 'sine') {
    if (!audioContext) return;
    
    const oscillator = audioContext.createOscillator();
    const gainNode = audioContext.createGain();
    
    oscillator.connect(gainNode);
    gainNode.connect(audioContext.destination);
    
    oscillator.frequency.value = frequency;
    oscillator.type = type;
    
    gainNode.gain.setValueAtTime(0, audioContext.currentTime);
    gainNode.gain.linearRampToValueAtTime(masterVolume * 0.3, audioContext.currentTime + 0.01);
    gainNode.gain.exponentialRampToValueAtTime(0.01, audioContext.currentTime + duration);
    
    oscillator.start(audioContext.currentTime);
    oscillator.stop(audioContext.currentTime + duration);
}

// Play catch sound (satisfying ding)
function playCatchSound() {
    if (!audioContext) return;
    
    // Play a pleasant ascending ding
    playTone(523.25, 0.1, 'sine'); // C5
    setTimeout(() => playTone(659.25, 0.15, 'sine'), 50); // E5
    setTimeout(() => playTone(783.99, 0.2, 'sine'), 100); // G5
}

// Play spawn sound (varied satisfying sound)
function playSpawnSound() {
    if (!audioContext) return;
    
    // Play a magical sparkle sound
    const baseFreq = 400 + Math.random() * 200;
    playTone(baseFreq, 0.2, 'sine');
    setTimeout(() => playTone(baseFreq * 1.5, 0.15, 'triangle'), 50);
}

// Initialize on page load
if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initAudio);
    } else {
        initAudio();
    }
}

