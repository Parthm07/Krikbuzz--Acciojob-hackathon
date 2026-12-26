/** Each of the 74 stored matches has two teams of its own: match n is CITIES[n - 1] against CITIES[n + 73], with the nicknames at the same places. No name is used twice. */
const CITIES = `Jaipur Kochi Pune Nagpur Surat Indore Bhopal Lucknow Kanpur Patna
Ranchi Raipur Guwahati Shillong Imphal Agartala Kohima Aizawl Gangtok Itanagar
Srinagar Jammu Shimla Dehradun Chandigarh Amritsar Ludhiana Jalandhar Patiala Bathinda
Delhi Gurugram Noida Faridabad Meerut Agra Mathura Aligarh Bareilly Moradabad
Varanasi Prayagraj Gorakhpur Jhansi Ayodhya Gwalior Ujjain Jabalpur Rewa Satna
Udaipur Jodhpur Kota Ajmer Bikaner Jaisalmer Alwar Bharatpur Ahmedabad Vadodara
Rajkot Bhavnagar Jamnagar Junagadh Gandhinagar Porbandar Anand Nashik Solapur Kolhapur
Sangli Satara Amravati Akola Nanded Latur Thane Ratnagiri Panaji Margao
Bengaluru Mysuru Mangaluru Hubballi Belagavi Udupi Shivamogga Hampi Ballari Tumakuru
Hyderabad Warangal Nizamabad Karimnagar Khammam Vijayawada Vizag Guntur Nellore Tirupati
Kurnool Rajahmundry Kakinada Anantapur Coimbatore Madurai Salem Erode Vellore Thanjavur
Trichy Tirunelveli Thoothukudi Karur Puducherry Kozhikode Thrissur Kollam Kannur Alappuzha
Palakkad Kottayam Kolkata Howrah Durgapur Asansol Siliguri Darjeeling Kharagpur Haldia
Bhubaneswar Jagdalpur Puri Rourkela Sambalpur Berhampur Dhanbad Jamshedpur Bokaro Hazaribagh
Gaya Muzaffarpur Bhagalpur Darbhanga Bilaspur Bhilai Durg Korba`.split(/\s+/);
const NICKNAMES = `Jets Kites Panthers Tigers Sharks Falcons Hawks Nawabs Pilots Rhinos
Rangers Rockets Rapids Raptors Racers Ravens Wolves Foxes Bears Lions
Leopards Lynxes Cheetahs Cobras Vipers Pythons Cougars Jaguars Pumas Eagles
Kestrels Ospreys Owls Herons Cranes Peacocks Swans Swifts Parrots Bulls
Bisons Buffaloes Stallions Mustangs Broncos Chargers Camels Elephants Tuskers Dolphins
Orcas Marlins Barracudas Stingrays Turtles Crocodiles Gators Otters Seals Hornets
Wasps Scorpions Spiders Fireflies Dragonflies Bees Beetles Geckos Dragons Phoenixes
Griffins Wizards Magicians Genies Legends Heroes Warriors Gladiators Samurais Spartans
Vikings Trojans Crusaders Guardians Sentinels Archers Lancers Cavaliers Knights Barons
Dukes Emperors Sultans Maharajas Viceroys Regents Nobles Princes Meteors Asteroids
Planets Galaxies Orbiters Voyagers Explorers Pioneers Nomads Wanderers Mavericks Renegades
Outlaws Bandits Raiders Pirates Buccaneers Corsairs Mariners Sailors Blazers Flames
Sparks Embers Infernos Volcanoes Bolts Cyclones Tornadoes Hurricanes Tempests Blizzards
Avalanches Glaciers Mountaineers Climbers Trekkers Trailblazers Sprinters Dashers Hammers Anvils
Arrows Sabres Shields Drummers Dancers Chieftains Admirals Comrades`.split(/\s+/);
export const MATCHES = CITIES.length / 2;

/** Players are in batting order. The last five bowl, in the styles listed. */
const SQUADS = [
  { keeper: 'S. Kulkarni', players: ['A. Mehra', 'K. Rao', 'V. Desai', 'S. Kulkarni', 'R. Shetty', 'N. Patil', 'D. Joshi', 'P. Naik', 'H. Pawar', 'M. Sawant', 'T. Gokhale'] },
  { keeper: 'G. Raman', players: ['R. Iyer', 'S. Natarajan', 'B. Krishnan', 'G. Raman', 'L. Subbu', 'V. Murali', 'K. Bala', 'A. Pillai', 'J. Siva', 'M. Venkat', 'P. Ganesh'] },
] as const;
export const PLAYERS = SQUADS.map((s) => s.players);

/** The two teams of match number `run`. After the last stored match the names start again with the first, exactly as the matches do. */
export function teamsOf(run: number) {
  const n = (run - 1) % MATCHES;
  return SQUADS.map((squad, i) => ({ ...squad, name: `${CITIES[n + i * MATCHES]} ${NICKNAMES[n + i * MATCHES]}` }));
}

const ANY_CITY = new RegExp(`\\b(?:${CITIES.join('|')})\\b`, 'g');
/** A city in the text that is not playing in this match, if there is one. */
export const strangeTeam = (text: string, teams: string[]) => text.match(ANY_CITY)?.find((city) => !teams.some((t) => t.startsWith(`${city} `)));

export const STYLES = ['off spin', 'fast', 'fast', 'medium pace', 'leg spin'] as const;
export type Style = (typeof STYLES)[number];
