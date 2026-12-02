import { normalizeHistoryMessage } from '../history/normalizeHistoryMessage.js';

const SIZE = 15;
const TURN_MS = 20000;
const ROULETTE_MS = 2800;
const ROULETTE_HOLD_MS = 650;

export default class OmokGame {
    constructor(onChange) {
        this.onChange = onChange;
        this.reset();
    }

    reset() {
        this.destroy();
        this.state = {
            board: Array(SIZE * SIZE).fill(0), phase: 'streamer',
            deadline: 0, winner: null, winningLine: [], lastMove: null, selected: null, spin: null
        };
        this.ballots = new Map();
        this.startTurn(1);
    }

    snapshot() {
        const counts = new Map();
        for (const number of this.ballots.values()) counts.set(number, (counts.get(number) ?? 0) + 1);
        const candidates = [...counts].sort(([a], [b]) => a - b)
            .map(([number, votes]) => ({ number, votes }));
        return { ...this.state, candidates, total: this.ballots.size, remaining: Math.max(0, this.state.deadline - Date.now()) };
    }

    emit() {
        this.onChange(this.snapshot());
    }

    action(action, number) {
        if (action === 'reset') this.reset();
        if (action === 'move' && this.state.phase === 'streamer' &&
            Date.now() < this.state.deadline &&
            Number.isInteger(number) && this.state.board[number - 1] === 0) this.place(number, 1);
    }

    startTurn(stone) {
        this.state.phase = stone === 1 ? 'streamer' : 'voting';
        this.state.deadline = Date.now() + TURN_MS;
        this.timer = setTimeout(() => {
            if (stone === 1) this.placeRandom(1);
            else this.finishVote();
        }, TURN_MS);
        this.emit();
    }

    acceptChat(message) {
        if (this.state.phase !== 'voting' || Date.now() >= this.state.deadline) return;
        const person = normalizeHistoryMessage(message);
        if (person?.kind !== 'text' || !/^\d{1,3}$/.test(person.content.trim())) return;
        const number = Number(person.content.trim());
        if (this.state.board[number - 1] !== 0) return;
        const voter = person.platform + ':' + person.userId;
        if (this.ballots.has(voter)) return;
        this.ballots.set(voter, number);
        this.emit();
    }

    finishVote() {
        const { candidates, total } = this.snapshot();
        this.state.deadline = 0;
        if (!total) {
            this.placeRandom(2);
            return;
        }
        const ticket = Math.floor(Math.random() * total);
        let cumulativeVotes = 0;
        const selected = candidates.find(({ votes }) => (cumulativeVotes += votes) > ticket);
        const sectorCenter = (cumulativeVotes - selected.votes / 2) / total;
        this.state.phase = 'roulette';
        this.state.spin = { duration: ROULETTE_MS, rotation: 5 * 360 + (1 - sectorCenter) * 360 };
        this.state.deadline = Date.now() + ROULETTE_MS;
        this.timer = setTimeout(() => {
            this.state.phase = 'roulette_result';
            this.state.selected = selected.number;
            this.state.deadline = 0;
            this.timer = setTimeout(() => this.place(selected.number, 2), ROULETTE_HOLD_MS);
            this.emit();
        }, ROULETTE_MS);
        this.emit();
    }

    placeRandom(stone) {
        const empty = this.state.board.flatMap((value, index) => value === 0 ? [index + 1] : []);
        this.place(empty[Math.floor(Math.random() * empty.length)], stone);
    }

    place(number, stone) {
        clearTimeout(this.timer);
        this.timer = null;
        const { board } = this.state;
        board[number - 1] = stone;
        this.state.deadline = 0;
        this.state.lastMove = number;
        this.state.selected = stone === 2 ? number : null;
        if (stone === 1) {
            this.ballots.clear();
            this.state.spin = null;
        }
        const winningLine = this.findWinningLine(number, stone);
        if (winningLine.length) {
            this.state.phase = 'finished';
            this.state.winner = stone;
            this.state.winningLine = winningLine;
        } else if (board.every(Boolean)) {
            this.state.phase = 'finished';
            this.state.winner = 0;
        } else {
            this.startTurn(stone === 1 ? 2 : 1);
            return;
        }
        this.emit();
    }

    findWinningLine(number, stone) {
        const row = Math.floor((number - 1) / SIZE);
        const col = (number - 1) % SIZE;
        for (const [dy, dx] of [[0, 1], [1, 0], [1, 1], [1, -1]]) {
            const line = [number];
            for (const side of [-1, 1]) {
                let y = row + side * dy;
                let x = col + side * dx;
                while (y >= 0 && y < SIZE && x >= 0 && x < SIZE && this.state.board[y * SIZE + x] === stone) {
                    const point = y * SIZE + x + 1;
                    if (side < 0) line.unshift(point);
                    else line.push(point);
                    y += side * dy;
                    x += side * dx;
                }
            }
            if (line.length >= 5) return line;
        }
        return [];
    }

    destroy() {
        clearTimeout(this.timer);
        this.timer = null;
    }
}
