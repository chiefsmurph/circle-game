// Wire contract between the server and the client. The server owns the game; the client only ever sends taps.

export const MAX_SEATS = 6; // original roomSettings maxPeople
export const GRACE_MS = 20_000; // reconnect window for the same seat
export const NAME_MIN = 3, NAME_MAX = 10; // original username rule
export const CHAT_MAX = 200;
export const MAX_TAP_QUEUE = 8;

/** original game's bad-word list, kept as is */
export const BAD_WORDS = ['fuck', 'cock', 'pus', 'dick', 'bastard', 'cunt', 'ass', 'nig', 'bitch'];
/** original bot names (first one is the classic "COMPUTER") */
export const BOT_NAMES = ['COMPUTER', 'manik', 'turnip', 'nashua', 'remla', 'tarren', 'zenbot', 'durnery', 'ronad', 'tona', 'tempest', 'larry', 'karalata', 'lucy'];
/** original banner messages ("saySomething") */
export const BANNERS = ['Circle Clash Party every day at 6:30 PST', "last week's winners - tie!...dikfuk & ggrff"];

export type SizeName = 'small' | 'medium' | 'large';
export interface RoomSettings { size: SizeName; round: number }
export const DEFAULT_ROOM_SETTINGS: RoomSettings = { size: 'medium', round: 20 };
export const ROUND_CHOICES = [15, 20, 30];

export type Phase = 'lobby' | 'count' | 'play' | 'reveal' | 'matchEnd';

export interface PlayerInfo { seat: number; name: string; bot: boolean; connected: boolean; wins: number; host: boolean; watching: boolean; score?: number }
export interface RoomState {
  code: string; // 'main-1' or the private code
  kind: 'main' | 'private';
  phase: Phase;
  you: number; // your seat, -1 if none
  settings: RoomSettings;
  players: PlayerInfo[];
  max: number;
  canAddBot: boolean;
  startsIn?: number; // ms until the next round countdown, if scheduled
}
export interface RoundStart { round: number; goAt: number; serverNow: number; roundTicks: number; size: SizeName; n: number; active: number[]; names: string[]; wins: number[] }
/** [tick, seat, x, y, clientSeq] */
export type TapEvent = [number, number, number, number, number];
export interface RoundEnd { round: number; counts: number[]; cells: number; pct: number[]; winners: number[]; winBy: number; winByPerc: number; wins: number[]; totalsPct: number[]; matchOver: boolean; active: number[]; names: string[] }
export interface MatchEnd { winners: number[]; wins: number[]; avgPct: number[]; names: string[]; active: number[]; nextIn: number }
