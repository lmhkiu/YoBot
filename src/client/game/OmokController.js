import config from '../../config.js';
import OmokGame from './OmokGame.js';

const STONE_SOUND = new URL('../assets/game/omok/place-stone.wav', import.meta.url);
const COUNTDOWN_SOUND = new URL('../assets/game/omok/countdown.wav', import.meta.url);
const VICTORY_SOUND = new URL('../assets/game/omok/victory.mp3', import.meta.url);
const WHEEL_COLORS = ['#995132', '#35655d', '#83566d', '#755824', '#4f6286', '#846336'];
const CONFETTI_COLORS = ['#fff1b3', '#efac53', '#d96a54', '#72b7a3', '#f5e4d6'];
const WINNING_STONE_STEP_MS = 170;
const WINNING_STONE_REVEAL_MS = 220;

export default class OmokController {
    init() {
        const byId = id => document.getElementById(id);
        this.connection = byId('game-connection');
        byId('game-title').textContent = '오목오목';
        this.phase = byId('omok-phase');
        this.time = byId('omok-time');
        this.seconds = byId('omok-seconds');
        this.roulette = byId('omok-roulette');
        this.rouletteTitle = byId('omok-roulette-title');
        this.wheelFrame = byId('omok-wheel-frame');
        this.wheel = byId('omok-wheel');
        this.result = byId('omok-result');
        this.total = byId('omok-total');
        this.candidates = byId('omok-candidates');
        this.reset = byId('omok-reset');
        this.board = byId('omok-board');
        this.stoneSources = new Set();
        this.stoneAudio = new AudioContext();
        this.stoneAudio.resume().catch(() => {});
        this.stoneLoad = new AbortController();
        const audio = this.stoneAudio;
        const { signal } = this.stoneLoad;
        fetch(STONE_SOUND, { signal })
            .then(response => {
                if (!response.ok) throw new Error(`Stone sound HTTP ${response.status}`);
                return response.arrayBuffer();
            })
            .then(data => audio.decodeAudioData(data))
            .then(buffer => { if (!signal.aborted) this.stoneBuffer = buffer; })
            .catch(error => { if (!signal.aborted) console.warn('Could not load stone sound', error); });
        this.countdownSound = new Audio(COUNTDOWN_SOUND.href);
        this.countdownSound.preload = 'auto';
        this.victorySound = new Audio(VICTORY_SOUND.href);
        this.victorySound.preload = 'auto';
        this.celebration = byId('omok-celebration');
        this.victoryTitle = byId('omok-victory-title');
        this.confetti = byId('omok-confetti');
        this.points = Array.from({ length: 225 }, (_, index) => {
            const point = document.createElement('button');
            point.type = 'button';
            point.onclick = () => this.game?.action('move', index + 1);
            point.style.left = ((index % 15 + 0.5) / 15 * 100) + '%';
            point.style.top = ((Math.floor(index / 15) + 0.5) / 15 * 100) + '%';
            return point;
        });
        this.board.replaceChildren(...this.points);
        this.reset.onclick = () => this.game?.action('reset');
        this.render(null, false, '서버 연결 중…');
        this.socket = new WebSocket('ws://localhost:' + config.PORT.CHAT_DISPLAY + '/?game=omok');
        this.socket.onmessage = event => {
            let message;
            try { message = JSON.parse(event.data); } catch { return; }
            if (!message || typeof message !== 'object') return;
            if (message.messageType === 'omok_chat') {
                this.game?.acceptChat(message);
            } else if (message.messageType === 'omok_host') {
                this.connection.textContent = '서버 연결됨';
                if (message.isHost) {
                    this.game ??= new OmokGame(state => this.render(state, true));
                } else {
                    this.render(null, false, '다른 브라우저에서 오목을 실행 중입니다.');
                }
            }
        };
        this.socket.onclose = event => {
            this.detachSocket();
            this.connection.textContent = '서버 연결 끊김';
            this.game?.destroy();
            this.game = null;
            try {
                this.render(null, false, event.code === 1008
                    ? 'YoBot 로컬 화면에서 오목을 열어 주세요.'
                    : '서버 연결이 끊겼습니다.');
            } finally {
                this.releaseAudio();
            }
        };
    }

    render(state, canControl, emptyMessage) {
        const previous = this.state;
        this.state = state;
        if (previous?.phase !== state?.phase || previous?.deadline !== state?.deadline) {
            this.lastCountdownSecond = null;
            this.countdownSound.pause();
        }
        if (state?.phase === 'streamer' || state?.phase === 'voting') {
            this.clock ??= setInterval(() => this.updateClock(), 80);
        } else if (this.clock != null) {
            clearInterval(this.clock);
            this.clock = null;
        }
        const winningLine = state?.winningLine ?? [];
        for (const [index, point] of this.points.entries()) {
            const stone = state?.board[index] ?? 0;
            const winningIndex = winningLine.indexOf(index + 1);
            point.dataset.stone = stone;
            point.textContent = stone ? '' : index + 1;
            point.setAttribute('aria-label', [`${index + 1}번`, '흑돌', '백돌'][stone]);
            point.disabled = Boolean(stone) || !canControl || state?.phase !== 'streamer';
            point.classList.toggle('omok-selected', winningIndex < 0 && state?.lastMove === index + 1);
            point.classList.toggle('omok-winning-stone', winningIndex >= 0);
            if (winningIndex >= 0) {
                point.style.setProperty('--omok-stone-delay', `${winningIndex * WINNING_STONE_STEP_MS}ms`);
            }
        }
        const phases = {
            streamer: '스트리머 차례',
            voting: '시청자 투표 중',
            roulette: '착수 번호 추첨 중',
            roulette_result: '착수 번호 당첨',
            finished: ['무승부', '스트리머 승리', '시청자 승리'][state?.winner]
        };
        this.phase.textContent = phases[state?.phase] ?? emptyMessage;
        this.renderCelebration(state, previous);
        this.reset.disabled = !canControl;
        this.renderRoulette(state, previous);
        this.total.textContent = state?.total ? `총 ${state.total}표` : '';
        this.candidates.replaceChildren(...(state?.candidates ?? []).map(({ number, votes }) => {
            const row = document.createElement('li');
            const percent = (100 * votes / state.total).toLocaleString('ko-KR', { maximumFractionDigits: 1 });
            row.textContent = `${number}번 · ${votes}표 (${percent}%)`;
            return row;
        }));
        this.updateClock();
        if (state?.lastMove != null && previous?.board[state.lastMove - 1] === 0 &&
            state.board[state.lastMove - 1] !== 0) {
            if (this.stoneBuffer && this.stoneAudio.state === 'running') {
                const source = this.stoneAudio.createBufferSource();
                source.buffer = this.stoneBuffer;
                source.connect(this.stoneAudio.destination);
                this.stoneSources.add(source);
                source.onended = () => {
                    source.onended = null;
                    source.disconnect();
                    this.stoneSources.delete(source);
                };
                source.start();
            }
        }
    }

    renderCelebration(state, previous) {
        const won = state?.phase === 'finished' && (state.winner === 1 || state.winner === 2);
        this.celebration.hidden = !won;
        if (!won) {
            clearTimeout(this.victoryTimer);
            this.victoryTimer = null;
            this.victorySound.pause();
            this.confetti.replaceChildren();
            return;
        }
        if (previous?.phase === 'finished' && previous.winner === state.winner) return;

        const winningLine = state.winningLine ?? [];
        const celebrationDelay = winningLine.length
            ? (winningLine.length - 1) * WINNING_STONE_STEP_MS + WINNING_STONE_REVEAL_MS + 180
            : 0;
        clearTimeout(this.victoryTimer);
        this.victoryTimer = setTimeout(() => {
            this.victoryTimer = null;
            this.victorySound.currentTime = 0;
            this.victorySound.play().catch(() => {});
        }, celebrationDelay);
        this.celebration.style.setProperty('--omok-celebration-delay', `${celebrationDelay}ms`);
        this.celebration.classList.toggle('omok-banner-bottom', winningLine.some(number => number <= 45));
        this.victoryTitle.textContent = state.winner === 1 ? '스트리머 승리!' : '시청자 팀 승리!';
        this.confetti.replaceChildren(...Array.from({ length: 32 }, (_, index) => {
            const piece = document.createElement('i');
            piece.style.left = `${3 + index * 3}%`;
            piece.style.backgroundColor = CONFETTI_COLORS[index % CONFETTI_COLORS.length];
            piece.style.animationDelay = `${celebrationDelay + (index * 73) % 540}ms`;
            piece.style.setProperty('--confetti-drift', `${(index % 9 - 4) * 12}px`);
            return piece;
        }));
    }

    renderRoulette(state, previous) {
        this.roulette.hidden = !state?.spin && state?.selected == null;
        this.rouletteTitle.hidden = !state?.spin;
        this.wheelFrame.hidden = !state?.spin;
        if (!state?.spin) {
            this.wheelAnimation?.cancel();
            this.wheelAnimation = null;
            this.wheel.replaceChildren();
            this.result.textContent = state?.selected == null ? '' : `득표 없음 · AI가 ${state.selected}번 착수`;
            return;
        }
        this.result.textContent = state.selected == null ? '추첨 중…' : `${state.selected}번 당첨`;
        const spinning = state.phase === 'roulette';
        if (spinning && previous?.phase === 'roulette' && previous.deadline === state.deadline) return;

        this.wheelAnimation?.cancel();
        this.wheelAnimation = null;
        const labels = [];
        let count = 0;
        const slices = state.candidates.map(({ number, votes }, index) => {
            const start = 360 * count / state.total;
            count += votes;
            const end = 360 * count / state.total;
            if (end - start >= 18) {
                const angle = (start + end) * Math.PI / 360;
                const label = document.createElement('span');
                label.textContent = number;
                label.style.left = `${50 + Math.sin(angle) * 35}%`;
                label.style.top = `${50 - Math.cos(angle) * 35}%`;
                labels.push(label);
            }
            return `${WHEEL_COLORS[index % WHEEL_COLORS.length]} ${start}deg ${end}deg`;
        });
        this.wheel.replaceChildren(...labels);
        this.wheel.style.background = slices.length === 1 ? WHEEL_COLORS[0] : `conic-gradient(${slices.join(', ')})`;
        const target = `rotate(${state.spin.rotation}deg)`;
        this.wheel.style.transform = target;
        if (spinning && state.remaining > 0) {
            this.wheelAnimation = this.wheel.animate(
                [{ transform: 'rotate(0deg)' }, { transform: target }],
                { duration: state.spin.duration, easing: 'cubic-bezier(0.12, 0.62, 0.22, 1)' }
            );
            this.wheelAnimation.currentTime = state.spin.duration - state.remaining;
        }
    }

    updateClock() {
        const remaining = Math.max(0, (this.state?.deadline ?? 0) - performance.now());
        const phase = this.state?.phase;
        const timedTurn = phase === 'streamer' || phase === 'voting';
        const seconds = Math.ceil(remaining / 1000);
        const countingDown = timedTurn && seconds >= 1 && seconds <= 5;
        this.time.hidden = !timedTurn;
        this.seconds.textContent = seconds;
        this.seconds.classList.toggle('omok-countdown', countingDown);
        if (countingDown &&
            (this.lastCountdownSecond == null || seconds < this.lastCountdownSecond)) {
            this.lastCountdownSecond = seconds;
            this.countdownSound.currentTime = 0;
            this.countdownSound.play().catch(() => {});
        }
    }

    releaseAudio() {
        clearTimeout(this.victoryTimer);
        this.victoryTimer = null;
        this.stoneLoad?.abort();
        this.stoneLoad = null;
        for (const source of this.stoneSources ?? []) {
            source.onended = null;
            source.stop();
            source.disconnect();
        }
        this.stoneSources?.clear();
        this.stoneAudio?.close().catch(() => {});
        this.stoneAudio = null;
        this.stoneBuffer = null;
        for (const key of ['countdownSound', 'victorySound']) {
            const sound = this[key];
            if (!sound) continue;
            sound.pause();
            sound.removeAttribute('src');
            sound.load();
            this[key] = null;
        }
    }

    detachSocket() {
        const socket = this.socket;
        if (!socket) return;
        this.socket = null;
        socket.onclose = null;
        socket.onmessage = null;
        if (socket.readyState < WebSocket.CLOSING) socket.close();
    }

    destroy() {
        this.game?.destroy();
        this.game = null;
        clearInterval(this.clock);
        this.clock = null;
        this.time.hidden = true;
        this.seconds.classList.remove('omok-countdown');
        this.wheelAnimation?.cancel();
        this.wheelAnimation = null;
        this.releaseAudio();
        this.detachSocket();
        this.reset.onclick = null;
        this.board.replaceChildren();
        if (this.celebration) this.celebration.hidden = true;
        this.confetti?.replaceChildren();
    }
}
