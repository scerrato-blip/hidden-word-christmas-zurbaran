const IRREGULAR_FORMS = {
  be: ["am", "is", "are", "was", "were", "been", "being"],
  become: ["becomes", "became", "becoming"],
  begin: ["begins", "began", "begun", "beginning"],
  bite: ["bites", "bit", "bitten", "biting"],
  break: ["breaks", "broke", "broken", "breaking"],
  bring: ["brings", "brought", "bringing"],
  build: ["builds", "built", "building"],
  burn: ["burns", "burnt", "burned", "burning"],
  buy: ["buys", "bought", "buying"],
  catch: ["catches", "caught", "catching"],
  choose: ["chooses", "chose", "chosen", "choosing"],
  come: ["comes", "came", "coming"],
  cost: ["costs", "costing"],
  cut: ["cuts", "cutting"],
  deal: ["deals", "dealt", "dealing"],
  do: ["does", "did", "done", "doing"],
  draw: ["draws", "drew", "drawn", "drawing"],
  dream: ["dreams", "dreamt", "dreamed", "dreaming"],
  drink: ["drinks", "drank", "drunk", "drinking"],
  drive: ["drives", "drove", "driven", "driving"],
  eat: ["eats", "ate", "eaten", "eating"],
  fall: ["falls", "fell", "fallen", "falling"],
  feed: ["feeds", "fed", "feeding"],
  feel: ["feels", "felt", "feeling"],
  fight: ["fights", "fought", "fighting"],
  find: ["finds", "found", "finding"],
  fit: ["fits", "fitted", "fitting"],
  fly: ["flies", "flew", "flown", "flying"],
  forget: ["forgets", "forgot", "forgotten", "forgetting"],
  forgive: ["forgives", "forgave", "forgiven", "forgiving"],
  freeze: ["freezes", "froze", "frozen", "freezing"],
  get: ["gets", "got", "gotten", "getting"],
  give: ["gives", "gave", "given", "giving"],
  go: ["goes", "went", "gone", "going"],
  grow: ["grows", "grew", "grown", "growing"],
  hang: ["hangs", "hung", "hanged", "hanging"],
  have: ["has", "had", "having"],
  hear: ["hears", "heard", "hearing"],
  hide: ["hides", "hid", "hidden", "hiding"],
  hit: ["hits", "hitting"],
  hold: ["holds", "held", "holding"],
  hurt: ["hurts", "hurting"],
  keep: ["keeps", "kept", "keeping"],
  know: ["knows", "knew", "known", "knowing"],
  lay: ["lays", "laid", "laying"],
  lead: ["leads", "led", "leading"],
  learn: ["learns", "learnt", "learned", "learning"],
  leave: ["leaves", "left", "leaving"],
  lend: ["lends", "lent", "lending"],
  let: ["lets", "letting"],
  lie: ["lies", "lay", "lain", "lying"],
  light: ["lights", "lit", "lighted", "lighting"],
  lose: ["loses", "lost", "losing"],
  make: ["makes", "made", "making"],
  mean: ["means", "meant", "meaning"],
  meet: ["meets", "met", "meeting"],
  pay: ["pays", "paid", "paying"],
  put: ["puts", "putting"],
  read: ["reads", "reading"],
  ride: ["rides", "rode", "ridden", "riding"],
  ring: ["rings", "rang", "rung", "ringing"],
  rise: ["rises", "rose", "risen", "rising"],
  run: ["runs", "ran", "running"],
  say: ["says", "said", "saying"],
  see: ["sees", "saw", "seen", "seeing"],
  seek: ["seeks", "sought", "seeking"],
  sell: ["sells", "sold", "selling"],
  send: ["sends", "sent", "sending"],
  set: ["sets", "setting"],
  shake: ["shakes", "shook", "shaken", "shaking"],
  shine: ["shines", "shone", "shining"],
  shoot: ["shoots", "shot", "shooting"],
  show: ["shows", "showed", "shown", "showing"],
  shut: ["shuts", "shutting"],
  sing: ["sings", "sang", "sung", "singing"],
  sink: ["sinks", "sank", "sunk", "sinking"],
  sit: ["sits", "sat", "sitting"],
  sleep: ["sleeps", "slept", "sleeping"],
  slide: ["slides", "slid", "sliding"],
  smell: ["smells", "smelt", "smelled", "smelling"],
  speak: ["speaks", "spoke", "spoken", "speaking"],
  spend: ["spends", "spent", "spending"],
  spill: ["spills", "spilt", "spilled", "spilling"],
  split: ["splits", "splitting"],
  spoil: ["spoils", "spoilt", "spoiled", "spoiling"],
  spread: ["spreads", "spreading"],
  stand: ["stands", "stood", "standing"],
  steal: ["steals", "stole", "stolen", "stealing"],
  stick: ["sticks", "stuck", "sticking"],
  strike: ["strikes", "struck", "striking"],
  swear: ["swears", "swore", "sworn", "swearing"],
  sweep: ["sweeps", "swept", "sweeping"],
  swim: ["swims", "swam", "swum", "swimming"],
  take: ["takes", "took", "taken", "taking"],
  teach: ["teaches", "taught", "teaching"],
  tear: ["tears", "tore", "torn", "tearing"],
  tell: ["tells", "told", "telling"],
  think: ["thinks", "thought", "thinking"],
  throw: ["throws", "threw", "thrown", "throwing"],
  understand: ["understands", "understood", "understanding"],
  wake: ["wakes", "woke", "woken", "waking"],
  wear: ["wears", "wore", "worn", "wearing"],
  win: ["wins", "won", "winning"],
  write: ["writes", "wrote", "written", "writing"],
};

const STOP_WORDS_NO_INFLECT = new Set([
  "a", "an", "the", "to", "of", "in", "on", "at", "by", "for", "from", "with",
  "up", "down", "out", "off", "over", "under", "into", "onto", "about", "after",
  "before", "around", "round", "away", "back", "behind", "through", "between",
  "against", "as", "so", "far", "not", "no", "or", "and", "be", "is", "are",
]);

function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function normalizeText(str) {
  return String(str || "")
    .replace(/[\u2018\u2019`]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, "-");
}

function expandWordVariants(word, allowSpellingSwap = true) {
  const w = word.toLowerCase();
  if (!w) return [];
  const forms = new Set([w]);

  if (STOP_WORDS_NO_INFLECT.has(w) || w.length < 2) {
    return Array.from(forms);
  }

  if (IRREGULAR_FORMS[w]) {
    for (const f of IRREGULAR_FORMS[w]) forms.add(f);
  }

  // Handle hyphenated words (e.g. open-minded -> open-minded | open minded)
  if (w.includes("-")) {
    const parts = w.split("-").filter(Boolean);
    if (parts.length > 1) {
      const lastForms = expandWordVariants(parts[parts.length - 1], allowSpellingSwap);
      const prefix = parts.slice(0, -1).map(escapeRegex).join("[\\s-]+");
      return lastForms.map((lf) => `${prefix}[\\s-]+${lf}`);
    }
  }

  // Regular plural / 3rd person
  if (/(?:s|x|z|ch|sh|o)$/.test(w)) {
    forms.add(`${w}es`);
  } else if (/[^aeiou]y$/.test(w)) {
    forms.add(`${w.slice(0, -1)}ies`);
    forms.add(`${w.slice(0, -1)}ied`);
    forms.add(`${w}ing`);
    forms.add(`${w.slice(0, -1)}ier`);
    forms.add(`${w.slice(0, -1)}iest`);
  } else {
    forms.add(`${w}s`);
  }

  // Past / participle / continuous / comparative
  if (!IRREGULAR_FORMS[w]) {
    if (w.endsWith("e") && !w.endsWith("ee") && !w.endsWith("ye") && !w.endsWith("oe")) {
      forms.add(`${w}d`);
      forms.add(`${w.slice(0, -1)}ing`);
      forms.add(`${w}r`);
      forms.add(`${w}st`);
    } else if (!/[^aeiou]y$/.test(w)) {
      forms.add(`${w}ed`);
      forms.add(`${w}ing`);
      forms.add(`${w}er`);
      forms.add(`${w}est`);
      // Short CVC doubling (e.g. fit -> fitted, drop -> dropped, ban -> banned, skip -> skipped)
      if (/^[^aeiou]*[aeiou][bcdfglmnprstvz]$/.test(w) && w.length >= 3) {
        const last = w[w.length - 1];
        forms.add(`${w}${last}ed`);
        forms.add(`${w}${last}ing`);
        forms.add(`${w}${last}er`);
        forms.add(`${w}${last}est`);
      }
    }
  }

  // British vs American -ise / -ize (guard against infinite recursion)
  if (allowSpellingSwap && w.endsWith("ise")) {
    const zBase = `${w.slice(0, -3)}ize`;
    for (const f of expandWordVariants(zBase, false)) forms.add(f);
  } else if (allowSpellingSwap && w.endsWith("ize")) {
    const sBase = `${w.slice(0, -3)}ise`;
    for (const f of expandWordVariants(sBase, false)) forms.add(f);
  }

  // British vs American -our / -or (e.g. behaviour/behavior, favour/favor)
  if (w.includes("our")) {
    const us = w.replace(/our/g, "or");
    forms.add(us);
    forms.add(`${us}s`);
  }

  return Array.from(forms).map(escapeRegex);
}

/**
 * Builds RegExp patterns from a Burlington wordlist entry.
 * Handles POS tags like `(n)`/`(v)`, optional particles like `succeed (in)`,
 * object placeholders `(someone)`/`(something)`, possessives `one's`, and inflections.
 */
export function buildWordPatterns(rawEntry) {
  let cleaned = normalizeText(rawEntry)
    .replace(/\((?:n|v|adj|adv|phr\s*v|prep|pron)\)/gi, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (!cleaned) return [];

  // Tokenize preserving parenthetical optional groups like (in) or (someone)
  const rawTokens = cleaned.match(/\([^)]+\)|[^\s]+/g) || [];
  const regexParts = [];

  for (let i = 0; i < rawTokens.length; i++) {
    const tok = rawTokens[i];
    const lower = tok.toLowerCase();

    if (lower === "(someone)" || lower === "(something)" || lower === "someone" || lower === "something") {
      // Allow 1 to 4 intervening words (or 0 if optional and skipped)
      regexParts.push({ type: "placeholder", optional: lower.startsWith("(") });
      continue;
    }

    if (/^\([^)]+\)$/.test(tok)) {
      const inner = tok.slice(1, -1).trim();
      if (!inner) continue;
      const variants = expandWordVariants(inner);
      regexParts.push({
        type: "word",
        optional: true,
        pattern: `(?:${variants.join("|")})`,
      });
      continue;
    }

    if (lower === "one's" || lower === "someone's") {
      regexParts.push({
        type: "word",
        optional: false,
        pattern: "(?:my|your|his|her|its|our|their|one's|someone's|[a-z]+['’]s|[a-z]+s['’])",
      });
      continue;
    }

    if (tok.includes("/")) {
      const alts = tok.split("/").map((a) => a.trim()).filter(Boolean);
      const altPatterns = alts.flatMap((a) => expandWordVariants(a));
      regexParts.push({
        type: "word",
        optional: false,
        pattern: `(?:${altPatterns.join("|")})`,
      });
      continue;
    }

    const stripped = tok.replace(/^[,.;:!?]+|[,.;:!?]+$/g, "");
    if (!stripped) continue;
    const variants = expandWordVariants(stripped);
    regexParts.push({
      type: "word",
      optional: false,
      pattern: variants.length === 1 ? variants[0] : `(?:${variants.join("|")})`,
    });
  }

  if (regexParts.length === 0) return [];

  let expr = "\\b";
  for (let i = 0; i < regexParts.length; i++) {
    const part = regexParts[i];
    if (part.type === "placeholder") {
      if (i === 0) continue;
      if (part.optional) {
        expr += "(?:\\s+[a-z0-9'\\-]+){0,4}";
      } else {
        expr += "(?:\\s+[a-z0-9'\\-]+){1,4}";
      }
      continue;
    }

    if (i === 0) {
      expr += part.pattern;
    } else if (part.optional) {
      expr += `(?:\\s+${part.pattern})?`;
    } else {
      expr += `\\s+${part.pattern}`;
    }
  }
  expr += "\\b";

  return [new RegExp(expr, "i")];
}

/**
 * Checks whether a spoken English transcript contains the hidden word/phrase.
 */
export function matchHiddenWord(transcript, rawEntry) {
  const normalized = normalizeText(transcript);
  if (!normalized.trim() || !rawEntry) {
    return { matched: false, matchedText: null, startIndex: -1, endIndex: -1 };
  }

  const patterns = buildWordPatterns(rawEntry);
  for (const regex of patterns) {
    const m = regex.exec(normalized);
    if (m) {
      return {
        matched: true,
        matchedText: m[0],
        startIndex: m.index,
        endIndex: m.index + m[0].length,
      };
    }
  }

  return { matched: false, matchedText: null, startIndex: -1, endIndex: -1 };
}
