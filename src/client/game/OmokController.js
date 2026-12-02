import config from '../../config.js';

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
        this.roulette = byId('omok-roulette');
        this.rouletteTitle = byId('omok-roulette-title');
        this.wheelFrame = byId('omok-wheel-frame');
        this.wheel = byId('omok-wheel');
        this.result = byId('omok-result');
        this.total = byId('omok-total');
        this.candidates = byId('omok-candidates');
        this.reset = byId('omok-reset');
        this.board = byId('omok-board');
        this.celebration = byId('omok-celebration');
        this.victoryTitle = byId('omok-victory-title');
        this.confetti = byId('omok-confetti');
        this.points = Array.from({ length: 225 }, (_, index) => {
            const point = document.createElement('button');
            point.type = 'button';
            point.onclick = () => this.send('move', index + 1);
            point.style.left = ((index % 15 + 0.5) / 15 * 100) + '%';
            point.style.top = ((Math.floor(index / 15) + 0.5) / 15 * 100) + '%';
            return point;
        });
        this.board.replaceChildren(...this.points);
        this.reset.onclick = () => this.send('reset');
        this.render(null, false, '서버 연결 중…');
        this.socket = new WebSocket('ws://localhost:' + config.PORT.CHAT_DISPLAY + '/?game=omok');
        this.socket.onmessage = event => {
            const { messageType, state, canControl } = JSON.parse(event.data);
            if (messageType !== 'omok_state') return;
            this.connection.textContent = '서버 연결됨';
            this.render(state, canControl, '게임이 종료되었습니다. 게임 선택에서 다시 열 수 있습니다.');
        };
        this.socket.onclose = () => {
            this.connection.textContent = '서버 연결 끊김';
            this.render(null, false, '서버 연결이 끊겼습니다.');
        };
    }

    send(action, number) {
        if (this.socket?.readyState === WebSocket.OPEN) {
            this.socket.send(JSON.stringify({ messageType: 'omok_action', action, number }));
        }
    }

    render(state, canControl, emptyMessage) {
        const previous = this.state;
        this.state = state;
        this.endsAt = performance.now() + (state?.remaining ?? 0);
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
            streamer: canControl ? '스트리머 차례' : '스트리머 차례 · 관전 중',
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
    }

    renderCelebration(state, previous) {
        const won = state?.phase === 'finished' && (state.winner === 1 || state.winner === 2);
        this.celebration.hidden = !won;
        if (!won) {
            this.confetti.replaceChildren();
            return;
        }
        if (previous?.phase === 'finished' && previous.winner === state.winner) return;

        const winningLine = state.winningLine ?? [];
        const celebrationDelay = winningLine.length
            ? (winningLine.length - 1) * WINNING_STONE_STEP_MS + WINNING_STONE_REVEAL_MS + 180
            : 0;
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
            this.result.textContent = state?.selected == null ? '' : `득표 없음 · ${state.selected}번 자동 착수`;
            return;
        }
        this.result.textContent = state.selected == null ? '추첨 중…' : `${state.selected}번 당첨`;
        const spinning = state.phase === 'roulette';
        if (spinning && previous?.phase === 'roulette' && previous.deadline === state.deadline) return;

        this.wheelAnimation?.cancel();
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
        const remaining = Math.max(0, this.endsAt - performance.now());
        const phase = this.state?.phase;
        this.time.textContent = phase === 'streamer' || phase === 'voting'
            ? `${Math.ceil(remaining / 1000)}초 남음` : '';
    }

    destroy() {
        clearInterval(this.clock);
        this.clock = null;
        this.wheelAnimation?.cancel();
        if (this.socket) {
            this.socket.onclose = null;
            this.socket.onmessage = null;
            this.socket.close();
        }
        this.reset.onclick = null;
        this.board.replaceChildren();
        this.celebration.hidden = true;
        this.confetti.replaceChildren();
    }
}
