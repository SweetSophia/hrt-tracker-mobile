import type { Lang } from './languages';

export const HELP_COPY_KEYS = [
    'help.title',
    'help.widgets.title',
    'help.widgets.intro',
    'help.widgets.screenshot.alt',
    'help.widgets.add.title',
    'help.widgets.add.body',
    'help.widgets.medication-time.title',
    'help.widgets.medication-time.body',
    'help.widgets.morning-evening.title',
    'help.widgets.morning-evening.body',
    'help.widgets.log.title',
    'help.widgets.log.body',
    'help.widgets.review.title',
    'help.widgets.review.body',
] as const;

export type HelpCopyKey = (typeof HELP_COPY_KEYS)[number];

export const HELP_COPY: Record<Lang, Record<HelpCopyKey, string>> = {
    zh: {
        'help.title': '帮助',
        'help.widgets.title': '小组件',
        'help.widgets.intro': '在 Android 主屏幕上就能记录用药。想看哪种药、哪个时间，就为它单独添加一个小组件。',
        'help.widgets.screenshot.alt': '上方是早晚两个用药小组件，下方是设置里的四种背景。',
        'help.widgets.add.title': '添加小组件',
        'help.widgets.add.body':
            '在 Android 主屏幕的空白处按住，然后选择小组件。找到本应用，把小组件拖到主屏幕上。想把小组件放大，可以长按后拖动边框。',
        'help.widgets.medication-time.title': '药物和时间',
        'help.widgets.medication-time.body':
            '选好药物和用药时间，再挑一个背景，点「保存」。以后想改，点小组件上的药名就行。没有设置用药时间的药物可以选「快速记录」，小组件会按方案里的用药频率记录。列表为空时，先去「用药方案」添加药物。',
        'help.widgets.morning-evening.title': '早晨和晚上',
        'help.widgets.morning-evening.body':
            '为早晨的剂量加一个格子，再为晚上的剂量加一个格子。每个格子保留自己的药物和本地时间。改其中一个，不会改另一个。',
        'help.widgets.log.title': '记录、撤销和编辑',
        'help.widgets.log.body':
            '今天提前用药也可以直接记。实际用药后点一下小组件，应用会按当时的时间记录。如果记录里已经有这一次，格子不会再加一条。撤销会去掉从小组件记下的那一条，但只在这条记录还没被改过的时候。编辑会修改这条记录，改过之后就不能再撤销。',
        'help.widgets.review.title': '较早的一次还没记录',
        'help.widgets.review.body':
            '如果到了较晚的计划时间，较早的格子还没记录，再点较早的格子不会直接记下，而会变成待核对。你可以填上实际服用的时间，跳过这一次，或者先留着不改。填上的时间要在同一天，而且不能晚于现在。较晚的格子仍然可以单独记录。',
    },
    'zh-TW': {
        'help.title': '說明',
        'help.widgets.title': '小工具',
        'help.widgets.intro': '在 Android 主畫面就能記錄用藥。可以為每種藥物和服藥時間各自新增一個小工具。',
        'help.widgets.screenshot.alt': '上方是早、晚兩個用藥小工具，下方是設定裡的四種背景。',
        'help.widgets.add.title': '加入小工具',
        'help.widgets.add.body':
            '在 Android 主畫面的空白處按住，然後選擇小工具。找到這個 App，把小工具拖到主畫面上。想放大顯示，可以長按小工具，再拖曳邊框。',
        'help.widgets.medication-time.title': '藥物和時間',
        'help.widgets.medication-time.body':
            '選好藥物和服藥時間，再挑一個背景，點「儲存」。之後點小工具上的藥名即可重新設定。沒有設定用藥時間的藥物可以選「快速記錄」，小工具會依用藥方案的頻率記錄。清單是空的時，請先到「用藥方案」加入藥物。',
        'help.widgets.morning-evening.title': '早晨和晚上',
        'help.widgets.morning-evening.body':
            '為早晨的劑量加一個方格，再為晚上的劑量加一個方格。每個方格保留自己的藥物和本地時間。改其中一個，不會改另一個。',
        'help.widgets.log.title': '記錄、復原和編輯',
        'help.widgets.log.body':
            '今天提早用藥也可以直接記錄。實際用藥後點一下小工具，App 會記下當時的時間。如果記錄裡已經有這一次，方格不會再加一筆。復原會去掉從小工具記下的那一筆，但只在這筆記錄還沒被改過的時候。編輯會修改這筆記錄，改過之後就不能再復原。',
        'help.widgets.review.title': '較早的一次還沒記錄',
        'help.widgets.review.body':
            '如果到了較晚的預定時間，較早的方格還沒記錄，再點較早的方格不會直接記下，而會改為待核對。你可以填上實際服用的時間，略過這一次，或先留著不改。填上的時間要在同一天，而且不能晚於現在。較晚的方格仍然可以單獨記錄。',
    },
    yue: {
        'help.title': '說明',
        'help.widgets.title': '小工具',
        'help.widgets.intro': '喺 Android 主畫面就可以記低用藥。每隻藥嘅每個服藥時間都可以加一個獨立小工具。',
        'help.widgets.screenshot.alt': '上面係朝早同夜晚嘅用藥小工具，下面係設定入面四款背景。',
        'help.widgets.add.title': '加小工具',
        'help.widgets.add.body':
            '喺 Android 主畫面空白位置撳住，然後揀小工具。搵到呢個 App，將小工具拖去主畫面。想睇清楚啲，可以撳住小工具再拖動邊框。',
        'help.widgets.medication-time.title': '藥同時間',
        'help.widgets.medication-time.body':
            '揀好藥同本地服藥時間，再揀背景，撳「儲存」。之後想改，撳小工具上面個藥名就得。冇設定用藥時間嘅藥可以揀「快速記錄」，小工具會跟「用藥方案」嘅頻率記低。清單係空嘅話，先去「用藥方案」加藥。',
        'help.widgets.morning-evening.title': '朝早同夜晚',
        'help.widgets.morning-evening.body':
            '朝早嗰劑加一個格，夜晚嗰劑再加一個格。每個格保留自己嘅藥同本地時間。改其中一個，唔會改另一個。',
        'help.widgets.log.title': '記錄、復原同編輯',
        'help.widgets.log.body':
            '今日早咗食藥都可以直接記低。食完藥撳一下小工具，就會記低當時嘅時間。如果記錄入面已經有呢一次，個格唔會再加一筆。復原會刪走從小工具記下嘅嗰筆，但只係喺呢筆記錄未改過嘅時候。編輯會改呢筆記錄，改咗之後就唔可以再復原。',
        'help.widgets.review.title': '早啲嗰次未記錄',
        'help.widgets.review.body':
            '如果到咗遲啲嘅預定時間，早啲嗰格仲未記錄，再點早啲嗰格唔會直接記下，而會變成待核對。你可以填返實際食藥嘅時間，跳過呢一次，或者先留住唔改。填嘅時間要係同一日，而且唔可以遲過而家。遲啲嗰格仍然可以自己記錄。',
    },
    en: {
        'help.title': 'Help',
        'help.widgets.title': 'Widgets',
        'help.widgets.intro':
            'Log a scheduled dose from your Android home screen. Pin a separate tile for each medication and time you want to see.',
        'help.widgets.screenshot.alt':
            'Morning and evening dose tiles above the four background choices in widget setup.',
        'help.widgets.add.title': 'Add the widget',
        'help.widgets.add.body':
            'Touch and hold an empty place on the Android home screen, then choose Widgets. Find this app and drag its widget onto the home screen. To see more detail, touch and hold the tile and drag its resize handles.',
        'help.widgets.medication-time.title': 'Medication and time',
        'help.widgets.medication-time.body':
            'Choose your medication, pick a background, then tap Save. For a medication without a set dose time, pick Quick log. It follows the frequency in your plan. Tap the medication name later to change the tile. If the list is empty, add a medication in Medication plan first.',
        'help.widgets.morning-evening.title': 'Morning and evening',
        'help.widgets.morning-evening.body':
            'Add a tile for the morning dose and another for the evening dose. Each tile keeps its own medication and local time. Changing one tile does not change the other.',
        'help.widgets.log.title': 'Log, undo, and edit',
        'help.widgets.log.body':
            'After taking today’s dose, tap the tile once to log the actual time, even if you took it early. If the dose is already in your records, the tile does not add another. Undo removes the log made from the widget, and only while that record is still unchanged. Edit changes the record, and Undo is no longer available after that edit.',
        'help.widgets.review.title': 'When an earlier dose is still open',
        'help.widgets.review.body':
            'If a later scheduled time arrives and an earlier tile has not been logged, tapping that earlier tile does not log it and moves it to Review. From Review you can enter the time you actually took it, skip it, or leave it unchanged. The time you enter has to be on that same day, and it cannot be later than now. The later tile can still be logged on its own.',
    },
    de: {
        'help.title': 'Hilfe',
        'help.widgets.title': 'Startbildschirm-Widget',
        'help.widgets.intro':
            'Trage eine geplante Dosis direkt auf dem Android-Startbildschirm ein. Für jedes Medikament und jede Uhrzeit kannst du eine eigene Kachel anlegen.',
        'help.widgets.screenshot.alt':
            'Morgen- und Abendkachel, darunter die vier Hintergründe in den Widget-Einstellungen.',
        'help.widgets.add.title': 'Widget hinzufügen',
        'help.widgets.add.body':
            'Halte eine freie Stelle auf dem Android-Startbildschirm gedrückt und wähle dann Widgets. Suche diese App und ziehe das Widget auf den Startbildschirm. Halte die Kachel gedrückt und ziehe am Rahmen, um sie zu vergrößern.',
        'help.widgets.medication-time.title': 'Medikament und Uhrzeit',
        'help.widgets.medication-time.body':
            'Tippe auf die Zeile mit dem Medikament und der gewünschten Ortszeit. Wähle einen Hintergrund und tippe auf „Speichern“. Über den Medikamentennamen auf der Kachel kannst du die Auswahl später ändern. Für ein Medikament ohne feste Uhrzeit wähle „Schnelleintrag“. Das Widget richtet sich nach dem Rhythmus im Medikationsplan. Ist die Liste leer, füge dort zuerst ein Medikament hinzu.',
        'help.widgets.morning-evening.title': 'Morgen und Abend',
        'help.widgets.morning-evening.body':
            'Füge eine Kachel für die Morgendosis hinzu und eine weitere für die Abenddosis. Jede Kachel behält ihr Medikament und ihre lokale Uhrzeit. Eine Änderung an der einen lässt die andere unverändert.',
        'help.widgets.log.title': 'Eintragen, rückgängig machen und bearbeiten',
        'help.widgets.log.body':
            'Tippe nach der heutigen Einnahme einmal auf die Kachel, um die tatsächliche Uhrzeit einzutragen, auch wenn du die Dosis früher genommen hast. Steht die Dosis schon in deinen Einträgen, fügt die Kachel keinen weiteren hinzu. Rückgängig entfernt den Eintrag aus dem Widget, solange dieser Eintrag unverändert ist. Bearbeiten ändert den Eintrag, und danach gibt es kein Rückgängig mehr.',
        'help.widgets.review.title': 'Wenn eine frühere Dosis noch offen ist',
        'help.widgets.review.body':
            'Wenn eine spätere geplante Uhrzeit erreicht ist und eine frühere Kachel nicht eingetragen wurde, führt ein Tippen auf die frühere Kachel nicht zum Eintrag, sondern zur Überprüfung. Du kannst die Uhrzeit eintragen, zu der du sie tatsächlich genommen hast, sie überspringen oder unverändert lassen. Die Uhrzeit muss am selben Tag liegen und darf nicht nach der aktuellen Zeit liegen. Die spätere Kachel kannst du weiterhin für sich eintragen.',
    },
    ja: {
        'help.title': 'ヘルプ',
        'help.widgets.title': 'ウィジェット',
        'help.widgets.intro':
            'Android のホーム画面から予定の服薬を記録できます。薬と服薬時刻の組み合わせごとにタイルを追加できます。',
        'help.widgets.screenshot.alt': '朝と夜の服薬タイル。その下に設定画面の4つの背景が並んでいます。',
        'help.widgets.add.title': 'ウィジェットを追加する',
        'help.widgets.add.body':
            'Android のホーム画面の空いている場所を長押しし、ウィジェットを選びます。このアプリを見つけて、ウィジェットをホーム画面へドラッグします。タイルを長押しして枠をドラッグすると、サイズを変えられます。',
        'help.widgets.medication-time.title': '薬と時刻',
        'help.widgets.medication-time.body':
            '薬と現地時刻が表示された行を選び、背景を選んで「保存」をタップします。後で設定を変更するには、タイルの薬名をタップします。服薬時刻を設定していない薬は「クイック記録」を選べます。服薬プランの頻度に合わせて記録できます。一覧が空なら、まず「服薬プラン」に薬を追加してください。',
        'help.widgets.morning-evening.title': '朝と夜',
        'help.widgets.morning-evening.body':
            '朝の服薬にタイルをひとつ、夜の服薬にもうひとつ追加します。各タイルは自分の薬と現地時刻を保ちます。一方を変えても、もう一方は変わりません。',
        'help.widgets.log.title': '記録、取り消し、編集',
        'help.widgets.log.body':
            '今日の分を服用したら、タイルを一度タップすると実際の服用時刻を記録できます。予定より早く服用した場合も使えます。その服薬がすでに記録にある場合、タイルは追加しません。取り消しは、ウィジェットから記録した分を、その記録が未変更のあいだだけ取り消します。編集すると記録が変わり、その後は取り消せません。',
        'help.widgets.review.title': '前の服薬がまだ未記録のとき',
        'help.widgets.review.body':
            'あとの予定時刻になっても前のタイルが未記録なら、前のタイルをタップしてもすぐには記録されず、確認になります。実際に飲んだ時刻を入力する、その回をスキップする、そのまま残す、のいずれかを選べます。入力する時刻は同じ日で、今より後にはできません。あとのタイルは別に記録できます。',
    },
    ko: {
        'help.title': '도움말',
        'help.widgets.title': '위젯',
        'help.widgets.intro':
            'Android 홈 화면에서 예정된 복약을 기록할 수 있어요. 약과 복용 시간별로 타일을 따로 추가하세요.',
        'help.widgets.screenshot.alt': '아침과 저녁 복약 타일 아래에 위젯 설정의 네 가지 배경이 표시돼요.',
        'help.widgets.add.title': '위젯 추가',
        'help.widgets.add.body':
            'Android 홈 화면의 빈 곳을 길게 누른 다음 위젯을 선택하세요. 이 앱을 찾아 위젯을 홈 화면으로 끌어다 놓으세요. 타일을 길게 누르고 테두리를 끌면 크기를 바꿀 수 있어요.',
        'help.widgets.medication-time.title': '약과 시각',
        'help.widgets.medication-time.body':
            '약 이름과 현지 시각이 표시된 줄을 고르고, 배경을 선택한 뒤 저장을 누르세요. 나중에 바꾸려면 타일의 약 이름을 누르세요. 복용 시간을 정하지 않은 약은 빠른 기록을 선택하세요. 복용 계획의 빈도에 맞춰 기록할 수 있어요. 목록이 비어 있으면 먼저 복용 계획에 약을 추가하세요.',
        'help.widgets.morning-evening.title': '아침과 저녁',
        'help.widgets.morning-evening.body':
            '아침 복용에 타일을 하나 두고, 저녁 복용에 타일을 하나 더 두세요. 각 타일은 자신의 약과 현지 시각을 유지해요. 하나를 바꿔도 다른 하나는 바뀌지 않아요.',
        'help.widgets.log.title': '기록, 실행 취소, 편집',
        'help.widgets.log.body':
            '오늘 복용분을 복용한 뒤 타일을 한 번 누르면 실제 복용 시간이 기록돼요. 예정 시간보다 일찍 복용한 경우에도 기록할 수 있어요. 그 복용이 이미 기록에 있으면 타일은 또 추가하지 않아요. 실행 취소는 위젯에서 남긴 기록을, 그 기록이 바뀌기 전까지만 지워요. 편집하면 기록이 바뀌고, 그 뒤에는 실행 취소할 수 없어요.',
        'help.widgets.review.title': '앞선 복용이 아직 기록되지 않았을 때',
        'help.widgets.review.body':
            '나중 예정 시각이 되었는데 앞선 타일이 기록되지 않았다면, 앞선 타일을 눌러도 바로 기록되지 않고 확인으로 바뀌어요. 실제로 복용한 시각을 입력하거나, 그 회를 건너뛰거나, 그대로 둘 수 있어요. 입력한 시각은 같은 날이어야 하고, 지금보다 늦을 수 없어요. 나중 타일은 따로 기록할 수 있어요.',
    },
    tr: {
        'help.title': 'Yardım',
        'help.widgets.title': 'Ana ekran widget’ı',
        'help.widgets.intro':
            'Planlanmış bir dozu Android ana ekranından kaydedin. Her ilaç ve saat için ayrı bir kutucuk ekleyebilirsiniz.',
        'help.widgets.screenshot.alt':
            'Sabah ve akşam dozu kutucukları, altlarında ise widget ayarlarındaki dört arka plan seçeneği.',
        'help.widgets.add.title': 'Widget ekleme',
        'help.widgets.add.body':
            'Android ana ekranında boş bir yere basılı tutun, ardından Widget’lar seçeneğini açın. Bu uygulamayı bulun ve widget’ı ana ekrana sürükleyin. Boyutunu değiştirmek için kutucuğa basılı tutup kenarlarını sürükleyin.',
        'help.widgets.medication-time.title': 'İlaç ve saat',
        'help.widgets.medication-time.body':
            'İlacınızı ve yerel saati gösteren satırı seçin. Bir arka plan seçip Kaydet’e dokunun. Seçimi değiştirmek için kutucuktaki ilaç adına dokunun. Saati belirlenmemiş ilaçlar için Hızlı kayıt seçeneğini kullanın. Kutucuk, plandaki kullanım sıklığına uyar. Liste boşsa önce “İlaç planı” bölümüne bir ilaç ekleyin.',
        'help.widgets.morning-evening.title': 'Sabah ve akşam',
        'help.widgets.morning-evening.body':
            'Sabah dozu için bir kutucuk, akşam dozu için bir kutucuk daha ekleyin. Her kutucuk kendi ilacını ve yerel saatini tutar. Birini değiştirmek diğerini değiştirmez.',
        'help.widgets.log.title': 'Kaydetme, geri alma ve düzenleme',
        'help.widgets.log.body':
            'Bugünkü dozunuzu aldıktan sonra, planlanan saatten önce almış olsanız bile, gerçek saati kaydetmek için kutucuğa bir kez dokunun. Doz kayıtlarda zaten varsa kutucuk bir tane daha eklemez. Geri al, widget’tan kaydedilen kaydı yalnızca o kayıt değişmeden duruyorsa siler. Düzenle kaydı değiştirir ve bundan sonra geri alma kullanılamaz.',
        'help.widgets.review.title': 'Önceki doz hâlâ açıkken',
        'help.widgets.review.body':
            'Daha sonraki planlanan saat geldiğinde önceki kutucuk kaydedilmemişse, önceki kutucuğa dokunmak dozu hemen kaydetmez ve gözden geçirmeye alır. İlacı gerçekten aldığınız saati girebilir, o dozu atlayabilir veya olduğu gibi bırakabilirsiniz. Girilen saat aynı güne ait olmalı ve şu andan sonra olmamalıdır. Sonraki kutucuk ayrıca kaydedilebilir.',
    },
    ru: {
        'help.title': 'Справка',
        'help.widgets.title': 'Виджеты',
        'help.widgets.intro':
            'Записывайте приём с главного экрана Android. Для каждого лекарства и времени можно добавить отдельную плитку.',
        'help.widgets.screenshot.alt':
            'Утренняя и вечерняя плитки, а под ними четыре варианта фона в настройках виджета.',
        'help.widgets.add.title': 'Добавить виджет',
        'help.widgets.add.body':
            'Нажмите и удерживайте пустое место на главном экране Android, затем выберите «Виджеты». Найдите это приложение и перетащите виджет на главный экран. Чтобы изменить размер плитки, нажмите и удерживайте её, затем потяните за край.',
        'help.widgets.medication-time.title': 'Лекарство и время',
        'help.widgets.medication-time.body':
            'Выберите строку с лекарством и местным временем, затем фон и нажмите «Сохранить». Чтобы изменить выбор, нажмите название лекарства на плитке. Для препарата без заданного времени выберите «Быстрая запись». Виджет учитывает частоту приёма из плана. Если список пуст, сначала добавьте препарат в разделе «План приёма».',
        'help.widgets.morning-evening.title': 'Утро и вечер',
        'help.widgets.morning-evening.body':
            'Добавьте плитку для утреннего приёма и ещё одну для вечернего. Каждая плитка хранит своё лекарство и своё местное время. Изменение одной не меняет другую.',
        'help.widgets.log.title': 'Запись, отмена и правка',
        'help.widgets.log.body':
            'Приняв сегодняшнюю дозу, нажмите плитку один раз, чтобы записать фактическое время приёма, даже если вы приняли её раньше запланированного. Если приём уже есть в записях, плитка не добавляет ещё один. «Отменить» убирает запись, сделанную из виджета, только пока эта запись не изменена. «Изменить» меняет запись, и после этого отмена уже недоступна.',
        'help.widgets.review.title': 'Если более ранний приём ещё не записан',
        'help.widgets.review.body':
            'Если наступает более позднее запланированное время, а более ранняя плитка не записана, нажатие на раннюю плитку не создаёт запись, а переводит её на проверку. Можно ввести время, когда вы действительно приняли дозу, пропустить её или оставить без изменений. Введённое время должно относиться к тому же дню и не может быть позже текущего. Более позднюю плитку по-прежнему можно записать отдельно.',
    },
    uk: {
        'help.title': 'Довідка',
        'help.widgets.title': 'Віджети',
        'help.widgets.intro':
            'Записуйте прийом із головного екрана Android. Для кожного препарату й часу можна додати окрему плитку.',
        'help.widgets.screenshot.alt':
            'Ранкова й вечірня плитки, а під ними чотири варіанти тла в налаштуваннях віджета.',
        'help.widgets.add.title': 'Додати віджет',
        'help.widgets.add.body':
            'Натисніть і утримуйте вільне місце на головному екрані Android, потім виберіть «Віджети». Знайдіть цей застосунок і перетягніть віджет на головний екран. Щоб змінити розмір плитки, натисніть і утримуйте її, а потім потягніть за край.',
        'help.widgets.medication-time.title': 'Препарат і час',
        'help.widgets.medication-time.body':
            'Виберіть рядок із препаратом і місцевим часом, потім тло й натисніть «Зберегти». Щоб змінити вибір, натисніть назву препарату на плитці. Для препарату без заданого часу виберіть «Швидкий запис». Віджет враховує частоту прийому за планом. Якщо список порожній, спершу додайте препарат у розділі «План прийому».',
        'help.widgets.morning-evening.title': 'Ранок і вечір',
        'help.widgets.morning-evening.body':
            'Додайте плитку для ранкового прийому і ще одну для вечірнього. Кожна плитка зберігає свій препарат і свій місцевий час. Зміна однієї не змінює іншу.',
        'help.widgets.log.title': 'Запис, скасування і редагування',
        'help.widgets.log.body':
            'Після прийому сьогоднішньої дози натисніть плитку один раз, щоб записати фактичний час прийому, навіть якщо ви прийняли її раніше запланованого. Якщо прийом уже є в записах, плитка не додає ще один. «Скасувати» прибирає запис, зроблений із віджета, лише доки цей запис не змінено. «Редагувати» змінює запис, і після цього скасування вже недоступне.',
        'help.widgets.review.title': 'Якщо раніший прийом ще не записано',
        'help.widgets.review.body':
            'Якщо настає пізніший запланований час, а ранішу плитку не записано, натискання на ранішу плитку не створює запис, а переводить її на перевірку. Можна ввести час, коли ви справді прийняли дозу, пропустити її або залишити без змін. Введений час має припадати на той самий день і не може бути пізнішим за поточний. Пізнішу плитку й далі можна записати окремо.',
    },
};
