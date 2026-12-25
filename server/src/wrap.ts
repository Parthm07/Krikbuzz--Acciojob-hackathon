/** One side in the match wrap, with its best batter and the best bowler against it. */
export interface Side {
  team: string; runs: number; wickets: number; overs: string;
  batter: { name: string; runs: number; balls: number };
  bowler: { name: string; wickets: number; runs: number };
}
/** The closing story of a match, sent with its last ball. */
export interface Wrap {
  winner: string | null;               // null when the match is tied
  result: string;
  innings: Side[];
  best: { name: string; did: string };   // player of the match, by the same points as Ask
  turn: string | null;                 // the winner's best over
  text: string;
}
