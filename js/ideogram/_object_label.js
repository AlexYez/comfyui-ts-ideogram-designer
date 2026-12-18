// Editor labels only. Never rewrite a model prompt or a saved layer.
const subjects = [
    [/\bmicrophone\b|микрофон/i, "Microphone", "Микрофон"],
    [/\bcamera\b|фотоаппарат/i, "Camera", "Фотоаппарат"],
    [/\bbicycle\b|велосипед/i, "Bicycle", "Велосипед"],
    [/\b(?:running shoe|sneaker|trainer)s?\b/i, "Sneaker", "Кроссовок"],
    [/\b(?:woman|girl|female model)\b/i, "Woman", "Девушка"],
    [/\b(?:man|male model)\b/i, "Man", "Мужчина"],
    [/\b(?:portrait|face)\b/i, "Portrait", "Портрет"],
    [/\b(?:bottle|flacon)\b/i, "Bottle", "Флакон"],
    [/\b(?:cheese)?burger\b/i, "Burger", "Бургер"],
    [/\b(?:headphones|earbuds)\b/i, "Headphones", "Наушники"],
    [/\b(?:car|suv|automobile)\b/i, "Car", "Автомобиль"],
    [/\b(?:cup|mug)\b/i, "Cup", "Чашка"],
    [/\bcandle\b/i, "Candle", "Свеча"],
    [/\b(?:phone|smartphone)\b/i, "Phone", "Телефон"],
    [/\b(?:poster|billboard)\b/i, "Poster", "Постер"],
    [/\b(?:logo|logotype)\b/i, "Logo", "Логотип"],
];
const roles = {
    product:["Product", "Товар"], character:["Character", "Персонаж"],
    subject:["Subject", "Главный объект"], background:["Background", "Фон"],
    portrait:["Portrait", "Портрет"], logo:["Logo", "Логотип"],
};
export function objectLabel(desc, role, lang, fallback) {
    const phrase = desc.split(/[,.;!?\n]|\s(?:with|holding|wearing|behind|beside|next to|on a|in a)\s/i, 1)[0].trim();
    const locale = Number(lang === "ru");
    const subject = subjects.find(([pattern]) => pattern.test(phrase));
    if (subject && phrase.length > 16) return subject[locale + 1];
    if (phrase && (phrase.length <= 32 && (!locale || /[а-яё]/i.test(phrase)))) return phrase;
    if (subject) return subject[locale + 1];
    if (roles[role]?.[locale]) return roles[role][locale];
    return phrase.length > 32 ? phrase.slice(0, 31).replace(/\s+\S*$/, "") + "…" : phrase || fallback;
}
