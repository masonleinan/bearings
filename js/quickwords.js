// Word lists for quick add, shared by the reader (quick.js) and the checker (quickcheck.js).

const set = (s) => new Set(s.trim().split(/\s+/));
// A lookup with nothing in it but its own words (a plain object also answers to "constructor").
const table = (o) => Object.assign(Object.create(null), o);

export const DAYS = table({
  sunday: 0, sun: 0, monday: 1, mon: 1, tuesday: 2, tues: 2, tue: 2, wednesday: 3, weds: 3, wed: 3,
  thursday: 4, thurs: 4, thur: 4, thu: 4, friday: 5, fri: 5, saturday: 6, sat: 6,
});
export const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
export const TOMORROW = set('tomorrow tmrw tmr tmw tmrow tmro tomo 2morrow 2moro 2mrw');

// Short and misspelled forms too far off for the spelling check below.
export const TYPOS = table({
  thrus: 'thursday', thrs: 'thursday', thr: 'thu', wedn: 'wednesday', wensd: 'wednesday', tomm: 'tomorrow', tmrrw: 'tomorrow',
  todya: 'today', tody: 'today', tdoay: 'today', todat: 'today', '2day': 'today', tonite: 'tonight', '2nite': 'tonight',
  thurz: 'thursday', wednes: 'wednesday', frid: 'friday', satur: 'saturday', nxt: 'next', evry: 'every',
});
// Short for a word that's fine in a name too ("date nite").
export const SHORTHAND = table({ nite: 'night', wknd: 'weekend' });

// Names that have a day, time or repeat in them. Nothing is read out of these. The number is the
// weekday they're on, so "Sunday school 9am" is this Sunday.
const WEEKLY = table({
  'sunday school': 0, 'sunday service': 0, 'sunday scaries': 0, 'sunday funday': 0, 'sunday ticket': 0, 'sunday night football': 0,
  'monday night football': 1, 'taco tuesday': 2, 'throwback thursday': 4, 'thursday night football': 4, 'casual friday': 5,
  'saturday night live': 6, 'saturday morning cartoons': 6,
});
export const nameDay = (name) => WEEKLY[name] ?? null;
export const NAMES = [
  ...Object.keys(WEEKLY),
  'black friday', 'good friday', 'cyber monday', 'ash wednesday', 'fat tuesday', 'shrove tuesday', 'super tuesday', 'giving tuesday',
  'maundy thursday', 'holy thursday', 'holy saturday', 'palm sunday', 'easter sunday', 'super bowl sunday', 'super bowl', 'hanukkah', 'ramadan', 'diwali', 'passover', 'small business saturday',
  'friday night lights', 'friday night funkin', 'friday the 13th', 'freaky friday', 'sunday best', 'saturday night fever',
  'manic monday', 'ruby tuesday', 'tgi fridays', "tgi friday's", 'tuesdays with morrie', 'today show', 'tonight show', 'usa today', '5 guys', 'the day after tomorrow', 'sunday times',
  'tomorrow never dies', 'tomorrow x together', 'edge of tomorrow', 'day after tomorrow movie', 'high noon', 'midnight sun', 'midnight mass',
  'midnight run', 'midnight snack', 'midnight blue', 'after midnight', 'midnight in paris', 'weekend at bernies', 'the weekend update',
  'every day carry', 'everyday carry', 'daily bread', 'daily planner', 'daily mail', 'the daily', 'march madness', 'may day', 'may the 4th', 'may the fourth',
  '4-h', '4h club', '4h meeting', '4h fair', '4h camp', '24 hour fitness', '5 hour energy', '7 eleven', '7-eleven', 'one day at a time', 'happy hour', 'rush hour', 'golden hour',
  'fourth of july fireworks', 'morning star', 'morning glory', 'day by day', '1 on 1', '1-on-1', 'one on one', '1:1', '1-1', 'doctor who',
].sort((a, b) => b.length - a.length);
// Titles that are also plain words. They only count after "watch" or "listen to", or with nothing after
// them: "the daily standup" and "lunch high noon" aren't the podcast and the film.
export const TITLES = new Set(['the daily', 'high noon', 'the day after tomorrow']);

// Real words one or two letters away from a day's name.
export const NOT_DAYS = set('sundar mondal sunray sundae sundaes sundry frida tomorrows tonights');

// Books and other names followed by numbers such as 3:16.
export const VERSES = set(`genesis gen exodus ex leviticus lev numbers deuteronomy deut joshua judges ruth samuel kings chronicles ezra
  nehemiah esther job psalm psalms ps proverbs prov ecclesiastes eccl song isaiah isa jeremiah jer lamentations ezekiel ezek daniel
  dan hosea joel amos obadiah jonah micah nahum habakkuk zephaniah haggai zechariah malachi matthew matt mark luke john acts romans
  rom corinthians cor galatians gal ephesians eph philippians phil colossians col thessalonians thess timothy tim titus philemon
  hebrews heb james peter pet jude revelation rev verse verses v vs surah quran`);

// Things that are numbered, so "chapters 3-5" isn't a time.
export const COUNTED = set(`chapter chapters ch chap chaps page pages pg pgs p pp problem problems prob probs question questions q qs
  exercise exercises ex section sections sec unit units lesson lessons module modules level levels age ages size sizes set sets rep reps
  step steps verse verses episode episodes ep eps season seasons line lines row rows slide slides week weeks grade grades score room
  rooms lab labs quiz quizzes part parts vol volume volumes no number numbers team teams track tracks item items figure figures fig
  tables table appendix act scene version v lane gate exit route highway apt suite bldg building floor invoice order lost won beat
  hw homework assignment assignments bus channel day days nba nfl ratio aisle bay dock pier terminal essay essays project projects paper papers report reports draft drafts book books phase post posts response worksheet worksheets seat seats pset psets topic topics lectures form forms rm locker code error zone lap laps round rounds field court studio screen kart`);
// "Math 1a" is a course, not one in the morning.
export const SUBJECTS = set('math maths calc calculus algebra stat stats physics phys chem chemistry bio biology econ cs ee me ce psych psychology history hist english engl eng philosophy phil geology geo art music spanish french german latin astro anthro soc sociology polisci comp ling');

// Things that happen at a set time.
export const EVENT_WORDS = set(`quiz shift shifts class classes lecture lectures seminar discussion appointment appt appointments meeting meetings mtg
  interview practice rehearsal game match tournament concert show party wedding funeral shower graduation ceremony flight dinner lunch
  brunch breakfast coffee movie church mass service audition auditions conference conferences conf ortho reservation checkup exam midterm final finals test recital orientation
  dentist doctor doctors dr orthodontist optometrist pediatrician dermatologist chiropractor podiatrist cardiologist gynecologist psychiatrist therapist therapy vet physical haircut massage standup 1:1 sync workshop webinar
  tutoring session date hangout bbq potluck festival parade performance play musical contest all-hands training office hearing court
  birthday banquet gala fair race marathon lesson lessons tryout tryouts reunion retreat mixer consultation consult screening viewing kickoff playdate happy-hour clinic checkin pickup bible worship fellowship`);
// Things people do at a set time that are as often a task: "yoga Friday CorePower 6pm".
const PASTIMES = set(`gym yoga pilates spin zumba crossfit tennis golf soccer basketball baseball softball volleyball hockey football pickleball
  bowling trivia karaoke poker drinks hike hiking run swim lift workout ski skiing choir band dance karate boxing zoom groceries errands
  picnic cookout deploy fireworks daycare carpool`);
export const goesOn = (w) => EVENT_WORDS.has(w) || PASTIMES.has(w);

// What a line is about settles an hour typed without am or pm: dinner at 7 is in the evening, and the
// dentist at 9 is in the morning.
const has = (s) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${s.split('\n').map((l) => l.trim()).join('')})(?![\\p{L}\\p{N}])`, 'iu');
export const CLUES = {
  early: has(`(?<!'s )wake(?! for)|waking|wake-?up|alarm|get up|getting up|be up|sunrise|breakfast|morning|first thing|school drop ?off|daycare drop ?off
    |before (?:work|school)|(?:leave|leaving|ready|up|dressed|out|lunch|lunches) for (?:school|work)`),
  // The trip to school or work. "Go to school basketball game" isn't one.
  trip: has(`(?:drop|dropping) (?:off )?(?:the |my )?kids?(?: off)?$|(?:drop|drive|take|walk|get|head|bus|bike|ride|go|be|kids|leave)(?: \\p{L}+){0,3} (?:to|at) (?:school|work|daycare|preschool|kindergarten)(?=$|\\s(?:with|by|and|then|early|in|on)\\s)`),
  rise: has('^up$|kids up|out of bed|awake'),
  forenoon: has('breakfast|morning|sunrise'),
  midday: has('brunch|lunch'),
  // Seen in the daytime and nowhere else.
  office: has(`delivers|delivered|^hair$|hair (?:appointment|appt|salon|color|trial)|fitting|passport (?:office|appointment|appt|renewal|photos?)|call (?:the |my )?(?:insurance|school|landlord|pharmacy|clinic|hospital|store|irs|hr|bank|vet|dentist|doctor)|all[- ]hands|plumber|electrician|contractor|movers|cleaners|handyman|exterminator|inspection|inspector|surgery|nurse|golf|tee time|well check|volunteer|dentist|doctor|doctors|dr|orthodontist|optometrist|vet|therapist|therapy|physical|checkup|bank|dmv|haircut|barber|lecture|lab|seminar
    |(?:flu|covid|allergy|tetanus|booster) shots?|(?:client|sales|conference|team|zoom|video|work|intro|screening|investor|status) calls?|hair and makeup|renew (?:my )?passport|interview|appointment|appt|standup|sync|consultation|advisor|advising|church|mass|funeral|exam|midterm|coffee|nails|massage|court|office
    |delivery|mechanic|oil change|brunch|farmers market|conference|lunch`),
  // Mostly, but an evening one isn't odd: "class at 8".
  mostly: has('school(?! (?:play|dance|concert|musical))|daycare|(?:car|dog|craft|trade|horse) show|(?:tennis|track|swim) (?:match|meet)|auditions?|class|classes|meeting|mtg|(?:campus|school|college|house|home|apartment|museum|office|city|walking|facility) tour|training|workshop|webinar|test|quiz|final|finals|orientation|deep work|focus time'),
  hobby: has(`(?:house|family|frat|fraternity|sorority|chapter|block|neighborhood) meeting|(?:puppy|birth|birthing|parenting|lamaze|obedience) class|rehearsal|yoga|dance|spin|zumba|pilates|pottery|cooking|art|painting|guitar|piano|music|karate|boxing|cycling|choir|band|bible|worship|book club|study group|small group|fitness
    |salsa|swing|ballet|improv|hoa|pta|aa|town hall|council|reunion|nba|nfl|mlb|nhl|ghost|pub|wine|scouts?|troop`),
  night: has(`dinner|supper|sunset|night|evening|nightclub|clubbing|movie|movies|concert(?! ticket)|gig|drinks|cocktails|karaoke|poker|trivia|(?:^|(?:in|to|for|before|kids?|baby)\\s)bed|bedtime|sleep
    |asleep|lights out|curfew|^home$|(?:be|come|coming|get|getting|back) home|closes|fireworks|bonfire|overnight|graveyard|happy hour|melatonin|bath ?time|lock up|close up|^date(?= with|$)`),
  // Said outright, so a word like "meeting" or "church" beside it doesn't change it.
  nightly: has('dinner|supper|night|evening'),
  // Got ready for or worked at night, but not then: "prom night hair at 9".
  fornight: has('evening (?:gown|wear|dress)|night (?:shift|hair|makeup|guard|light|stand)'),
  // Supper time and after school: at 6 or 7 these are in the evening.
  sociable: has('party|games?|match|^show$|(?<=\\S\\s)(?<!(?:car|dog|craft|home|trade|horse)\\s)show|pizza|sushi|tacos|burgers|ramen|bbq|cookout|potluck|reservation|restaurant|trick or treat(?:ing)?|babysitter|sitter'),
  // Things that are as often first thing: "tennis match at 7", "game day haircut at 7".
  // Always later on, wherever it is: "party at Jen's apartment at 7".
  feast: has('party|pizza|sushi|tacos|burgers|ramen|bbq|cookout|potluck'),
  sunup: has('golf|tee time|track|swim|tennis|trade|apartment|open house'),
  booked: has('(?<!after\\s)(?:interview|haircut|appointment|appt|inspection|checkup|fitting)$'),
  // "Pick up the kids from practice at 7"
  after: has('from (?:the |a |his |her |their )?(?:\\p{L}+ )?(?:practice|soccer|football|basketball|baseball|softball|volleyball|hockey|lacrosse|wrestling|dance|ballet|gymnastics|karate|rehearsal|party|playdate|game|movies?|concert)'),
  fetch: has('pick(?:ing)? up (?:the |my )?kids?|pick(?:ing)? up (?:\\p{L}+ ){1,3}(?:from|at) (?:the )?(?:school|daycare|preschool)|(?:daycare|school) pick ?up'),
  // Evening for some and daytime for others: "party at 10".
  either: has('party|fundraiser|haunted|bar|club|gala|hangout|closing|recital|performance(?! review)|theater|theatre|opera|musical|ballet|comedy show|talent show|gig'),
  kids: has('birthday|bday|kids?|camp|recital|ballet|rehearsal|house closing|class'),
  asleep: has('bed|bedtime|sleep|asleep|curfew|lights out'),
  late: has('night|overnight|graveyard'),
  // What the thing itself is, at the end of a stretch of words: "office dinner", "coffee and a movie", but not
  // "movie theater interview".
  evenings: has(`(?:dinner|supper|nightclub|clubbing|drinks|cocktails|karaoke|poker|trivia|movies?|concert|gig|bedtime|asleep|curfew|lights out|happy hour|sunset|bonfire|fireworks|night
    |(?:^|(?:in|to|for|before|kids?|baby)\\s)bed|(?:night|evening) (?:class|shift|run|walk|swim|out|school|service|mass|routine|meds|game|market))(?=$|\\s(?:with|w/|at|in|on|for|and|then|after|before|by|from|to|@|&)\\s)`),
  camp: has('camp'),
  up: has('out of bed|awake|dressed|kids up|be up|get up|^up$|in (?:the )?office|get to (?:the )?(?:gym|work|school)|coffee made|leave(?! work| the office| school)|on the road|out the door|be ready|be at|arrive'),
  dark: has('(?<!\'s )wake(?! for)|waking|alarm|get up|be up|early flight|early train|(?:for|to|be at) (?:the )?airport'),
  off: has('leave|leaving|drop off|drop kids|out the door|on the road|be at|be there|arrive|be ready|at the|get ready'),
  active: has('gym|run|jog|jogging|swim|workout|work out|lift|flight|airport|leave(?! work)|catch|bike|hike|shift|^work$|crossfit|be up|fish|fishing|hunt|hunting|walk'),
  evening: has('school play|school dance|performance(?! review)|theater|theatre|opera|musical|comedy show|talent show'),
  eve: has('watch(?! (?:the )?(?:kids?|baby|webinar|lecture|training|dog|dogs))|netflix|hang(?! (?:pictures?|curtains?|shelf|shelves|lights|tv|art|up))|hang out|babysit|(?<!(?:car|dog|craft|home|trade|horse)\\s)show(?! (?:house|home|apartment|condo))|play(?! (?:date|golf|tennis|pickleball|soccer|outside))'),
  dawn: has('flight|open (?:the |up (?:the )?)?(?:shop|store|cafe|gym|pool)|race|marathon|5k|10k|hike|hiking|long run|triathlon|tee time'),
  // A shop, an office or someone at work: "call Jake at 10" could be either.
  daytime: has(`call with|call (?:(?:the|my|our|your|a) )?(?:\\p{L}+ )?(?:lawyer|attorney|accountant|cpa|advisor|adviser|agent|realtor|broker|lender|mechanic|plumber|electrician|contractor|roofer|painter|handyman|landscaper|exterminator|landlord|manager|boss|supervisor|coach|teacher|principal|registrar|counselor|professor
    |clients?|customers?|vendor|supplier|recruiter|employer|office|company|support|service|services|department|dept|dmv|irs|bank|credit union|insurance|dealership|dealer|shop|store|salon|restaurant|hotel|airline|florist|bakery|caterer|venue|library|church|city|county|utility|electric|comcast|verizon|ups|fedex|usps
    |financial aid|housing|leasing|school|daycare|clinic|hospital|pharmacy|cvs|walgreens|dentist|doctor|dr|vet|therapist|orthodontist|dermatologist|surgeon|nurse|pediatrician|hr)|visit|mail|ship|return|bank|deliver|drop off|pick ?up(?!(?: \\p{L}+){1,3} from (?:work|practice|rehearsal|(?:the )?airport|(?:a )?party))|vote|register
    |(?:at|to) the (?:nursery|garden center|store|shop|mall|museum|zoo|library|park|market|cafe|bakery|post office)`),
};
// Words that sound like a clue but are part of something else: a bed frame, a bar exam, "back to school".
export const NOT_CLUES = has(`bed (?:frames?|sheets?|bath.*)|bedding|party (?:platters?|supplies|favors?|hats?|city|plann\\w+)|alarm (?:company|system|guy|repair|inspection|battery|install\\w*)|pizza dough|(?:bar|bat) mitzvahs?|bar (?:exam|prep|stools?)
  |sleep (?:study|clinic|doctor|apnea)|(?:book|chess|drama|math|science|french|spanish|debate|robotics|garden|kids|school|art|coding|glee|key) club|club (?:meeting|fair|soccer|volleyball|practice|sports)
  |back to school|early (?:dismissal|release)|make (?:the |my )?beds?|(?:movie|concert|show|game) tickets?|return (?:the )?movies?|breakfast (?:stuff|food|ingredients)|fix (?:the )?alarm|(?:put|start|prep|defrost|thaw) dinner|dinner (?:ingredients|stuff|prep)|home (?:depot|goods|loan|inspection|warranty|insurance|owners?|inspector)`);
// "Run a mile in 10 min" is a goal, but most things "in 10 min" are ten minutes from now.
export const GOALS = set('run swim bike row finish solve beat complete');
// The time given with one of these is often the other thing's: "study for exam Friday 9am".
export const ABOUT_EVENT = set('cancel reschedule confirm move change swap skip plan invite rsvp postpone');
// "30 min walk", "a thirty minute run": the length is how long to spend on it.
export const ACTIVITIES = set('gym homework hw laundry cleaning chores piano guitar abs treadmill walk run jog workout nap swim bike ride hike yoga stretch stretching study practice break session call chat warmup warm-up cardio meditation reading cleanup massage drive game');
// A line that starts with one of these is something to do, whatever else is in it.
export const VERBS = set(`call ring phone text email message msg dm buy get grab book schedule write draft prep prepare study finish start do make pay pack
  review plan cancel reschedule confirm read clean send print sign submit turn reply respond ask remind check find order return drop bring take
  wash cook bake fix install update upload download post register renew apply research look watch listen practice organize sort file scan
  pick set move change tell let go walk feed water mow vacuum fold iron charge fill refill replace repair wrap mail ship cut trim
  learn revise edit build test try see visit figure decide compare add remove delete put throw empty sweep mop dust shop rent transfer
  deposit withdraw donate sell list invite rsvp thank follow note log track measure count create design record help need remember email
  postpone reheat heat type grade paint slack proofread defrost thaw marinate assemble decorate restock organise unpack declutter recycle wipe scrub polish rake shovel deliver collect distribute
  load box attend leave skip swap cover switch request think finalize complete work-on catch use open close lock unlock wake swim run lift stretch
  meditate pray journal collect gather return venmo eat drink nap sleep relax`);
// Words that are things to do in some lines and part of a name in others: "paint class", "grade 3 concert".
export const NOT_DOING = /^(bake sale|track (team|meet|practice)|paint (class|night|party|session|workshop)|heat (game|vs)|polish (class|mass|lessons?|festival|church)|grade (\d+|level|school|meeting)|type (\d|one|two))(?![\p{L}])/iu;
// "30 minute meals", "2 hour delay": here the length says what it is, not how long to spend.
export const DESCRIBED = set('meal meals city photo photos delay parking layover rule notice warranty energy cleaner cleaners fitness film special episode video videos tutorial recipe recipes timer limit window wait timeout')
// Words that carry on after a day or time: "Friday with Sam", "3pm at Olive Garden".
export const CONNECTORS = set('with w/ w at about re for from to via in on near and by because so if when while then after before please pls asap instead again maybe urgent also too first during over regarding concerning');
// The words that go with "in" at the end of a line: "turn it in Friday", "take car in".
export const WITH_IN = 'turn|hand|send|check|sleep|move|moves|moving|stay|fly|flies|flying|get|gets|come|comes|coming|drop|log|sign|call|pop|bring|put|clock|take|trade|be|is|weigh|dial';
// "2nd period", "3rd floor": which one it is, not the 2nd or 3rd of the month.
const OF_ORDINAL = "(?:period|weeks?|grade|graders?|floor|drafts?|editions?|place|half|quarter|hour|street|st|ave|avenue|rounds?|years?|birthday|bday|anniversary|annual|time|chapter|trimester|semester|block|attempts?|season|step|phase|part|shift|dose|shot|one|course)(?![\\p{L}])";
export const ORDINAL_OF = new RegExp(`^\\s+${OF_ORDINAL}`, 'iu');
// Another day or time right after the first: "Friday 3pm, 5pm", "the 1st and 15th". Not "3pm, 2nd floor" or "7pm, 4 people".
const NTHS = `(?:\\d{1,2}(?:st|nd|rd|th)|first|second|third|fourth|last)(?![\\p{L}])(?!\\s+${OF_ORDINAL})`;
const DAYTIMES = '(?:morning|afternoon|evening|night|noon|midnight)(?![\\p{L}])';
export const ANOTHER = new RegExp(`^\\s*(?:(?:and|&|/|or|to|thru|through)\\s*(?:the\\s+)?(?:${NTHS}|${DAYTIMES}|\\d(?!\\d*(?:st|nd|rd|th)))|,\\s*(?:the\\s+)?(?:${NTHS}|${DAYTIMES}|\\d{1,2}(?::\\d\\d)?\\s*[ap]\\.?m|\\d{1,2}:\\d\\d|\\d{1,2}(?=\\s*(?:,|and\\s|or\\s|$))))`, 'iu');
export const NUMBERS = table({ one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12 });

// How many typing slips apart two words are: a letter wrong, missing, added, or two swapped.
export function slips(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[a.length][b.length];
}

const WEEK = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const FULL = [...WEEK, ...WEEK.map((d) => `${d}s`), 'tomorrow', 'tonight'];
// The day names a misspelled word is closest to: [] when it isn't one, two when it could be either.
export function closeDays(word) {
  const w = word.toLowerCase();
  if (w.length < 5 || NOT_DAYS.has(w) || FULL.includes(w)) return [];
  const near = FULL.filter((f) => f[0] === w[0]).map((f) => [f, slips(w, f)]).filter(([f, n]) => n <= (f.length >= 8 ? 2 : 1));
  const best = Math.min(...near.map(([, n]) => n));
  return near.filter(([, n]) => n === best).map(([f]) => f);
}
