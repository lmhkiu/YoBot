// 기본적으로 3사의 scrapper들을 관리하고, 하나의 ChatReceiver와 통신을 한다.
// 3사의 채팅 서버와 통신하는 입장에서는 client이지만, 
// ChatBot 시스템에서는 로컬 index.html 과 통신하는 server의 역할이다.

import ChzzkScraper from './chzzk/ChzzkScrapper.js';
import SoopScraper from './soop/SoopScrapper.js';
import TwitchScrapper from './twitch/TwitchScrapper.js';
import config from '../../../config.js';
import MarbleGame from '../game/MarbleGame.js';
import { normalizeHistoryMessage } from '../history/normalizeHistoryMessage.js';
import WebSocket, { WebSocketServer } from 'ws';

export default class ChatHub {

    constructor(historyStore = null) {
        this.historyStore = historyStore;
        this.chzzkScrapper = null;
        this.soopScrapper = null;
        this.twitchScrapper = null;
        this.wss = null;
        this.clients = [];
        this.gameHost = null;
        this.game = null;



        this.messageBuffer = new Map(); // messageId → message
        this.clientLastSeen = new Map(); // client → timestamp
        this.maxBufferSize = 1000;
    
    }

    async init() {


        //포메터와 통신할 소켓 생성
        await this.createWebSocketDisplay();

        //채팅 스크래퍼 초기화
        this.chzzkScrapper = new ChzzkScraper();
        await this.chzzkScrapper.init(this);

        this.soopScrapper = new SoopScraper();
        await this.soopScrapper.init(this);

        this.twitchScrapper = new TwitchScrapper();
        await this.twitchScrapper.init(this);

        // Let the local chat window open even when a platform is offline.
        if (config.CHZZK.CHANNEL_ID) {
            this.chzzkScrapper.connectToChzzkChat().catch(error => console.error('치지직 채팅 연결 실패:', error.message));
        }
        if (config.SOOP.CHANNEL_ID) {
            this.soopScrapper.connectToSoopChat().catch(error => console.error('숲 채팅 연결 실패:', error.message));
        }
        if (config.TWITCH.CHANNEL_ID) {
            this.twitchScrapper.connectToTwitchChat().catch(error => console.error('트위치 채팅 연결 실패:', error.message));
        }


    }

    getBroadcastDate() {
        return this.soopScrapper.getBroadcastDate();
    }

    //포메터와 통신할 소켓, scarpper가 서버가 된다. 치지직 채팅 서버 연결은 클라이언트지만.
    //클라이언트와 통신할 소켓 생성 함수
    async createWebSocketDisplay() {
        this.wss = new WebSocketServer({ port: config.PORT.CHAT_DISPLAY });

        this.wss.on('connection', (ws, request) => {
            ws.on('error', () => {
                console.log('chatDisplay 클라이언트 에러');
                ws.terminate();
            });
            const query = new URL(request.url, 'http://localhost').searchParams;
            ws.omokClient = query.get('game') === 'omok';
            if (ws.omokClient) {
                const local = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(request.socket.remoteAddress);
                const allowedOrigins = ['localhost', '127.0.0.1', '[::1]']
                    .map(host => new URL(`http://${host}:${config.PORT.SERVER}`).origin);
                if (!local || !allowedOrigins.includes(request.headers.origin)) {
                    ws.close(1008, 'Invalid Omok origin');
                    return;
                }
            }
            this.cancelShutdownTimer();
            ws.gameClient = query.get('game') === 'marble';
            ws.localGameClient = ws.gameClient && ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(request.socket.remoteAddress);
            if (ws.localGameClient && !this.gameHost) {
                this.gameHost = ws;
                if (!this.game) {
                    this.game = new MarbleGame({
                        mapId: query.get('map'),
                        onChange: state => this.sendGameState(state)
                    });
                }
            }
            ws.historyUser = query.get('history') === '1' ? { platform: query.get('platform'), userId: query.get('userId') } : null;
            console.log('chatDisplay 클라이언트 연결됨');
            this.clients.push(ws);
            if (ws.omokClient) {
                if (!this.omokHost && !this.destroyed) this.omokHost = ws;
                this.sendOmokHostStatus(ws);
            }
            if (ws.gameClient && this.game) this.sendGameState(this.game.snapshot());

            this.clientLastSeen.set(ws, 0);

        
            ws.on('message', (message) => {
                if (ws.omokClient) return;
                let data;
                try { data = JSON.parse(message); } catch { return; }
                if (!data || typeof data !== 'object') return;
                if (data.messageType === 'marble_action') {
                    if (data.action === 'take_control') {
                        if (ws.localGameClient && this.game && this.game.state.phase !== 'racing') {
                            this.gameHost = ws;
                            if (this.game.state.phase === 'finished') this.game.reset();
                            else this.sendGameState(this.game.snapshot());
                        }
                        return;
                    }
                    if (ws === this.gameHost) {
                        if (data.action === 'leave') {
                            this.game?.destroy();
                            this.game = null;
                            this.gameHost = null;
                            for (const client of this.clients) {
                                if (client.gameClient) client.close(1000, 'Game mode ended');
                            }
                        } else if (data.action === 'add_exclusion' || data.action === 'remove_exclusion') {
                            this.game?.changeExcludedUser(data.user, data.action === 'add_exclusion');
                        } else this.game?.action(data.action, data.maxPlayers);
                    }
                    return;
                }
                console.log('chatDisplay 메시지 수신:', data);
                switch (data.messageType) {
                    case 'request_broad_time':
                        // 방송 시간 정보 전송
                        this.soopScrapper?.sendBroadTime();
                        break;

                    case 'ping':
                        // Keep-Alive 응답
                        ws.send(JSON.stringify({
                            messageType: 'pong',
                            timestamp: Date.now()
                        }));
                        break;
                    case 'request_missed_messages':
                        // 누락된 메시지 전송
                        this.sendMissedMessages(ws, data.lastSeen);
                        break;
                    case 'shutdown':
                        // 서버 종료
                        this.onShutdownCallback();
                        break;
                    default:
                        console.log('알 수 없는 메시지 타입:', data.messageType);
                        break;
                }
            });


            ws.on('close', () => {
                this.clients = this.clients.filter(client => client !== ws);
                if (ws === this.omokHost) {
                    this.omokHost = null;
                    if (!this.destroyed) {
                        const nextHost = this.clients.find(client => client.omokClient && client.readyState === WebSocket.OPEN);
                        if (nextHost) {
                            this.omokHost = nextHost;
                            this.sendOmokHostStatus(nextHost);
                        }
                    }
                }
                if (this.gameHost === ws) {
                    this.gameHost = this.clients.find(client => client.localGameClient && client.readyState === WebSocket.OPEN) ?? null;
                    if (this.game?.state.phase === 'racing') this.game.abortRace();
                    else if (this.game?.state.phase === 'finished') this.game.reset();
                    else if (this.gameHost && this.game) this.sendGameState(this.game.snapshot());
                }
                console.log('chatDisplay 클라이언트 연결 종료');
                if (!this.clients.some(client => client.gameClient)) {
                    this.game?.destroy();
                    this.game = null;
                    this.gameHost = null;
                }

                // 마지막 확인 시간 기록
                this.clientLastSeen.delete(ws);

                // 모든 클라이언트가 연결 종료되었을 때 server.js의 shutdown 호출
                if (this.clients.length === 0) {
                    console.log('모든 클라이언트 연결 종료');
                    
                    console.log('모든 클라이언트 연결 종료 - 5초 후 shutdown 예약');
                    this.scheduleShutdown();
                }
            });

        });

    

        await new Promise((resolve, reject) => {
            this.wss.once('error', reject);
            this.wss.once('listening', () => {
                this.wss.off('error', reject);
                resolve();
            });
        });
        console.log(`WebSocket 서버 대기 중: ws://localhost:${config.PORT.CHAT_DISPLAY}`);

    }
    // shutdown 스케줄링 메서드
    scheduleShutdown() {
        if (this.destroyed) return;
        this.cancelShutdownTimer(); // 기존 타이머 취소
        this.shutdownTimer = setTimeout(() => {
            if (this.clients.length === 0 && this.onShutdownCallback) {
                console.log(`${config.SERVER.SHUTDOWN_DELAY}ms 경과 - shutdown 실행`);
                this.onShutdownCallback();
            }
        }, config.SERVER.SHUTDOWN_DELAY);
    }
    
    // 타이머 취소 메서드
    cancelShutdownTimer() {
        if (this.shutdownTimer) {
            clearTimeout(this.shutdownTimer);
            this.shutdownTimer = null;
        }
    }

    // 메시지 브로드캐스트
    broadcast(message) {
        console.log('ChatHub clients count:', this.clients.length);
        console.log('Broadcasting message:', message);

        this.game?.acceptChat(message);
        if (this.omokHost?.readyState === WebSocket.OPEN) {
            const person = normalizeHistoryMessage(message);
            if (person?.kind === 'text') {
                const { platform, userId, content } = person;
                this.omokHost.send(JSON.stringify({ messageType: 'omok_chat', platform, userId, content, kind: 'text' }));
            }
        }
        const historyUser = this.historyStore?.record(message);
        const messageWithId = {
            ...message,
            historyUser,
            messageId: this.generateMessageId(),
            timestamp: Date.now()
        };

        // 버퍼에 메시지 저장
        this.messageBuffer.set(messageWithId.messageId, messageWithId);
 
        // 오래된 메시지 정리
        this.cleanupOldMessages();

        this.clients.forEach(client => {
            if (client.readyState === WebSocket.OPEN) {
                if (client.gameClient || client.omokClient) return;
                if (client.historyUser) {
                    if (historyUser && client.historyUser.platform === historyUser.platform && client.historyUser.userId === historyUser.userId) {
                        client.send(JSON.stringify({ messageType: 'history_changed' }));
                    }
                    return;
                }
                client.send(JSON.stringify(messageWithId));
                this.clientLastSeen.set(client, Date.now());
            }
        });
    }

    sendOmokHostStatus(client) {
        client.send(JSON.stringify({ messageType: 'omok_host', isHost: client === this.omokHost }));
    }

    sendGameState(state) {
        for (const client of this.clients) {
            if (client.gameClient && client.readyState === WebSocket.OPEN) {
                const canControl = client === this.gameHost;
                client.send(JSON.stringify({
                    messageType: 'marble_state',
                    state: canControl && this.game ? { ...state, excludedUsers: [...this.game.excludedUsers.values()] } : state,
                    canControl,
                    canTakeControl: client.localGameClient && client !== this.gameHost && state.phase !== 'racing'
                }));
            }
        }
    }

    generateMessageId() {
        return `msg_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
    }
 
    cleanupOldMessages() {
        const fiveMinutesAgo = Date.now() - config.CHAT_DISPLAY.MESSAGE_BUFFER_DURATION;
        
        for (const [messageId, message] of this.messageBuffer) {
            if (message.timestamp < fiveMinutesAgo) {
                this.messageBuffer.delete(messageId);
            }
        }
    }

    // 클라이언트 재연결 시 누락된 메시지 전송
    sendMissedMessages(client, lastSeenTime = 0) {
        const lastSeen = lastSeenTime || this.clientLastSeen.get(client) || 0;
        
        const missedMessages = Array.from(this.messageBuffer.values())
            .filter(msg => msg.timestamp > lastSeen)
            .sort((a, b) => a.timestamp - b.timestamp);
 
        if (missedMessages.length > 0) {
            console.log(`Sending ${missedMessages.length} missed messages to client`);
            
            missedMessages.forEach(msg => {
                client.send(JSON.stringify(msg));
            });
        }
    }

    setShutdownCallback(callback) {
        this.onShutdownCallback = callback;
    }

    destroy() {
        console.log('ChatHub 자원 해제 시작...');
        this.destroyed = true;
        this.omokHost = null;
        this.game?.destroy();
        this.cancelShutdownTimer();
        this.onShutdownCallback = null;
        
        // 각 스크래퍼 WebSocket 연결 종료
        // 각 스크래퍼의 destroy 메서드 호출
        if (this.chzzkScrapper && this.chzzkScrapper.destroy) {
            this.chzzkScrapper.destroy();
        }
        if (this.soopScrapper && this.soopScrapper.destroy) {
            this.soopScrapper.destroy();
        }
        if (this.twitchScrapper && this.twitchScrapper.destroy) {
            this.twitchScrapper.destroy();
        }
        
        // WebSocket 서버 종료
        if (this.wss) {
            for (const client of this.wss.clients) client.close(1000);
            this.wss.close();
        }
        
        console.log('ChatHub 자원 해제 완료');
    }

}
