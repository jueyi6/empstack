// Whether a prompt asks for a text in a language whose letters all count against the reply. One that only names such a
// language (a bug in an English course, a complaint about English answers) does not. A request this misses costs little:
// the note that sends the reply back lets Claude end the turn.

const LATIN = "(?:English|French|German|Spanish|Portuguese|Italian|Vietnamese|Indonesian|Dutch|Turkish|Swedish|Norwegian|Danish|Finnish|Czech|Hungarian|Romanian)";
const STYLE = "(?:(?:formal|casual|polite|plain|simple|natural|fluent|proper|clear|good|better|business|American|British|US|UK|Brazilian|Mexican) )?";
const KO = "(?:영어|영문|프랑스어|불어|독일어|스페인어|포르투갈어|이탈리아어|베트남어|인도네시아어|네덜란드어|폴란드어|터키어|튀르키예어|스웨덴어|노르웨이어|덴마크어|핀란드어|체코어|헝가리어|루마니아어|English)";
const ZH = "(?:英[语語文]|法[语語]|德[语語]|西班牙[语語]|葡萄牙[语語]|意大利[语語]|越南[语語])";
const JA = "(?:英語|英文|フランス語|ドイツ語|スペイン語|ポルトガル語|イタリア語|ベトナム語|インドネシア語)";
const RU_VERB = "(?:напиш|пиши|ответ|отвеч|состав|перевед|сдела|объясн|перекла|відпов|зроб|поясн|одгово|отговор)";
const EL_VERB = "(?:γράψ|απ[άα]ντ|πες|εξήγη|μετ[άα]φρ)";

const either = (...forms) => new RegExp(forms.join("|"), "iu");

const ASKS = either(
  String.raw`\b(?:re)?(?:write|draft|compose|answer|reply|respond|translate|summari[sz]e|explain|put|say|give|send|tell|do|make|create|generate|phrase|word)\b.{0,80}\b(?:in|into|to) ${STYLE}${LATIN}\b`,
  String.raw`^\s*(?:in|into) ${STYLE}${LATIN}\b|\b${LATIN}(?: version)?,? please\b|^\s*${LATIN}(?: version)?\s*$`,
  String.raw`(?:^|\b(?:please|let['’]?s|can you|and|now) )\s*(?:use|speak|switch (?:back )?to|make it) ${STYLE}${LATIN}(?=\s*$| (?:for|from|please|instead|now|only)\b)`,
  String.raw`\b(?:give|generate|create|make|produce|want|need)\b.{0,30}\b${LATIN} (?:version|translation|summary|draft|text|copy|e?-?mail|letter|message|readme|description|abstract)\b`,
  String.raw`\b(?:write|draft|compose)\b.{0,40}\b${LATIN}\b`,
  String.raw`\btranslate (?:this|that|these|those|it|the|my|all|into|to|from)\b`,
  // "영어로 나오는 화면" is a screen in English, not a request.
  String.raw`${KO}\s?으?로(?!\s*(?:된|되|돼|나[오와옴온]|뜨|떠|뜬|보이|보여\s?주는|보여(?!\s?[줘주])|표시|적[혀힌]|쓰[여인]|써\s?있|써진|쓴|작성[된되돼]|번역[된되돼]|번역이))(?:\s*$|\s?(?:바꿔|고쳐)|.{0,60}?(?:써|쓰|적어|작성|번역(?!하는)|답|정리|설명|요약|말해|옮겨|만들|다듬|잡아|보내|부탁|(?:보여|알려)\s?[줘주]|읽어|얘기(?!하는)|대화(?!하는)|하[고자]|해(?:\s*$|\s?[줘주])))`,
  String.raw`${KO}(?:\s?으?로 된)?\s?(?:.{0,20}\s)?(?:메일|이메일|편지|글|답장|문장|문구|설명|제목|본문|초안|버전|요약|소개|이력서|메시지|보고서|README|리드미|커밋|댓글|주석|안내문|공지).{0,20}?(?:써|쓰|작성|만들어|적어|정리|달아|다듬|보내)`,
  String.raw`${KO}판.{0,10}?(?:써|작성|만들어|정리)`,
  String.raw`번역(?:을|본)?\s?(?:좀\s?)?(?:해\s*(?:$|[줘봐달라]|주(?!는))|부탁)|번역\s?좀\s*$|영작해`,
  String.raw`(?:用|以|改成|换成|換成|[译譯]成|翻成|写成|寫成)\s?${ZH}`,
  String.raw`[写寫].{0,12}${ZH}`,
  String.raw`(?:请|請|把|将|將|帮|幫).{0,60}翻[译譯]|翻[译譯](?:一下|这|這|以下|下面)`,
  String.raw`${JA}[でに](?!\s*(?:表示|出[てるた]|なっ))(?:\s*$|.{0,60}?(?:書|返[信答事]|答え|作っ|作成|訳|説明|まとめ|お願|直し))`,
  String.raw`(?:翻訳|英訳)(?:\s*$|して|を?お願)`,
  String.raw`${RU_VERB}.{0,80}(?:(?:на|по)[ -](?:англ|енгл|франц|немец|испан)|англійською)`,
  String.raw`(?:(?:на|по)[ -](?:англ|енгл|франц|немец|испан)|англійською).{0,40}${RU_VERB}`,
  String.raw`(?<!\p{L})(?:перевед(?:и|ите)|перекла(?:ди|діть|сти)|преведи(?:те)?)(?!\p{L})`,
  String.raw`${EL_VERB}.{0,80}στα αγγλικ|μετ[άα]φρασ[εέ](?!\p{L})|μεταφράστε`,
  String.raw`(?:اكتب|أجب|اجب|رد|ترجم|لخص|اشرح).{0,80}(?:بال|إلى ال|الى ال)(?:لغة ال)?[إا]نجليزية`,
  String.raw`(?<!\p{L})ترجم(?:ها|ه|ي|وا|لي)?(?!\p{L})`,
  String.raw`به انگلیسی.{0,60}(?:بنویس|جواب|پاسخ|ترجمه|توضیح)|ترجمه کن|انگریزی میں.{0,60}(?:لکھ|جواب|بتا)|ترجمہ کر`,
  String.raw`(?:כת[ובי]+|ענה|עני|נסח|סכם|תרג[םמי]+).{0,80}[בל]אנגלית|(?<!\p{L})(?:תרגם|תרגמי|תתרגם)(?!\p{L})`,
  String.raw`(?:เขียน|ตอบ|แปล|สรุป|อธิบาย).{0,80}(?:ภาษา)?อังกฤษ|(?:ช่วย|กรุณา|โปรด)แปล|แปล(?:ให้|ข้อความ|ย่อหน้า|เป็น)`,
  String.raw`अंग्रे(?:ज़|ज़|ज)ी में.{0,60}(?:लिख|जवाब|उत्तर|बता|समझा|अनुवाद)|इंग्रजी(?:त|मध्ये).{0,60}(?:लिह|उत्तर|सांग)|(?:अनुवाद|भाषांतर) कर`,
);

// A complaint ("why do you answer in English?", but not "explain why it failed in English"), a "do not", or a translation into the language that is set.
const NOT = either(
  String.raw`\b(?:why (?:do|did|does|are|is|was|were|would|must|should|can|the|am|not)|don['’]?t|do not|never|stop|instead of (?:in )?${LATIN})\b`,
  String.raw`왜(?![가-힣])(?!.{0,40}[는은인]지(?:\s|를|도))|지\s?(?:마|말|않)`,
  "为什么|為什麼|为何|不要|别|別用|不用|请勿",
  "なぜ|なんで|どうして|ないで|せずに|しない",
  String.raw`(?<!\p{L})(?:не|почему|зачем|чому|навіщо|зашто|защо|γιατί|μην?|لماذا|ليش|لا|چرا|کیوں|مت|نہیں|אל|לא|למה|מדוע)(?!\p{L})`,
  String.raw`(?:نکن|ننویس|نده)(?!\p{L})`,
  "ทำไม|อย่า|ไม่",
  String.raw`(?:क्यों|मत|नहीं|नको|नका)(?![\p{L}\p{M}])`,
);
const OWN = {
  Korean: "(?:한국어|한국말|한글|우리말)로(?!\\s?(?:된|쓴|쓰인|적힌|작성된))",
  Chinese: "[成用为為]\\s?(?:中文|[汉漢][语語]|[简簡繁][体體]|普通[话話])",
  Japanese: "日本語[にで訳]|和訳",
  Russian: "на русск",
  Ukrainian: "українською",
  Bulgarian: "на българск",
  Serbian: "на српск",
  Greek: "στα ελληνικ",
  Arabic: "(?:إلى ال|الى ال|بال)(?:لغة ال)?عربية",
  Persian: "به فارسی",
  Urdu: "اردو میں",
  Hebrew: "[לב]עברית",
  Thai: "เป็น(?:ภาษา)?ไทย",
  Hindi: "हि(?:न्दी|ंदी) में",
  Marathi: "मराठी(?:त|मध्ये)",
  Nepali: "नेपालीमा",
};

// `text` is the prompt without its code and quotes.
export function asksOther(text, { name }) {
  const own = either(OWN[name], String.raw`\b(?:in|into|to) ${name}\b`);
  // "A 말고 B" asks for B alone.
  const parts = text.split(/[.!?。？！؟,，、;\n]+/).map((s) => s.replace(/^.*말고/, ""));
  return parts.some((s) => ASKS.test(s) && !NOT.test(s) && !own.test(s));
}
