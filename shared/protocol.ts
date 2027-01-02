import type { Pace } from './engine/stack';
// Wire contract between the server and the client. The server owns the game; the client only ever sends taps.

export const MAX_SEATS = 6; // original roomSettings maxPeople
export const GRACE_MS = 20_000; // reconnect window for the same seat
export const NAME_MIN = 3, NAME_MAX = 10; // original username rule
export const CHAT_MAX = 200;
export const MAX_TAP_QUEUE = 8;
/** holding is the main way to play: 8 circles a second (John 12/31: "a ton of them"). Tapping tops out at the same speed, so the game is about WHERE, not about fast fingers or auto-clickers */
export const TAP_BURST = 6, TAP_REFILL = 8, HOLD_RATE = 8;

/** original game's bad-word list, kept as is */
export const BAD_WORDS = ['fuck', 'cock', 'pus', 'dick', 'bastard', 'cunt', 'ass', 'nig', 'bitch'];
/** original bot names (first one is the classic "COMPUTER") */
export const BOT_NAMES = ['COMPUTER', 'manik', 'turnip', 'nashua', 'remla', 'tarren', 'zenbot', 'durnery', 'ronad', 'tona', 'tempest', 'larry', 'karalata', 'lucy'];
/** original banner messages ("saySomething") */
export const BANNERS = ['Circle Battle Party every day at 6:30 PST'];

export type SizeName = 'small' | 'medium' | 'large';
export type SpeedName = 'slow' | 'medium' | 'fast';
/** best: 1 = every round is its own game (the big room, always; John 12/31); 5 = first to 3 wins, at most 5 rounds (friends can choose it) */
export interface RoomSettings { size: SizeName; speed: SpeedName; round: number; best: 1 | 5; /* how fast circles come back; random unless somebody picks */ pace: Pace | 'random' }
export const DEFAULT_ROOM_SETTINGS: RoomSettings = { size: 'medium', speed: 'medium', round: 15, best: 1, pace: 'random' };
export const ROUND_CHOICES = [10, 15, 20];

export type Phase = 'lobby' | 'count' | 'play' | 'reveal' | 'matchEnd';

export interface PlayerInfo { seat: number; name: string; bot: boolean; connected: boolean; wins: number; host: boolean; watching: boolean; onBreak?: boolean; score?: number }
export interface RoomState {
  code: string; // 'main-1' or the private code
  kind: 'main' | 'private';
  phase: Phase;
  you: number; // your seat, -1 if none
  settings: RoomSettings;
  players: PlayerInfo[];
  max: number;
  canAddBot: boolean;
  picker: number; // seat that may pick the next game's settings right now (private: the host; main room: the match winner), -1 if nobody
  startsIn?: number; // ms until the next round countdown, if scheduled
}
export interface RoundStart { id: string; /* one per round ever played: round numbers repeat when every game is one round */ round: number; goAt: number; serverNow: number; roundTicks: number; size: SizeName; speed: SpeedName; n: number; active: number[]; names: string[]; wins: number[]; best: 1 | 5; /* missing = normal */ pace?: Pace }
/** [tick, seat, x, y, clientSeq] */
export type TapEvent = [number, number, number, number, number];
export interface RoundEnd { round: number; counts: number[]; cells: number; pct: number[]; winners: number[]; winBy: number; winByPerc: number; wins: number[]; totalsPct: number[]; matchOver: boolean; active: number[]; names: string[] }
export interface MatchEnd { winners: number[]; wins: number[]; avgPct: number[]; names: string[]; active: number[]; nextIn: number; best: 1 | 5 }

/** recent winners board: rolling windows, top 10 by matches won in a main room */
export const WIN_WINDOWS = ['hour', 'day', 'week', 'month'] as const;
export type WinWindow = (typeof WIN_WINDOWS)[number];
export const WIN_WINDOW_MS: Record<WinWindow, number> = { hour: 3_600_000, day: 86_400_000, week: 7 * 86_400_000, month: 30 * 86_400_000 };
export interface WinRow { username: string; wins: number }
