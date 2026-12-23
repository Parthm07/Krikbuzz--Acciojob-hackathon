/** Players are in batting order. The last five bowl, in the styles listed. */
export const TEAMS = [
  { name: 'Mumbai Monsoons', keeper: 'S. Kulkarni', players: ['A. Mehra', 'K. Rao', 'V. Desai', 'S. Kulkarni', 'R. Shetty', 'N. Patil', 'D. Joshi', 'P. Naik', 'H. Pawar', 'M. Sawant', 'T. Gokhale'] },
  { name: 'Chennai Comets', keeper: 'G. Raman', players: ['R. Iyer', 'S. Natarajan', 'B. Krishnan', 'G. Raman', 'L. Subbu', 'V. Murali', 'K. Bala', 'A. Pillai', 'J. Siva', 'M. Venkat', 'P. Ganesh'] },
] as const;
export const STYLES = ['off spin', 'fast', 'fast', 'medium pace', 'leg spin'] as const;
export type Style = (typeof STYLES)[number];
