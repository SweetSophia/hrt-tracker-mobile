import type { Lang } from './languages';

const EN_PAST_DOSES_HELP_COPY = {
    'help.past-doses.intro':
        'Use this wizard to fill gaps in History from a schedule you followed. You can check each entry before saving. The screenshots use example records.',
    'help.past-doses.open.title': 'Open the wizard',
    'help.past-doses.open.body':
        'In History, choose Add dose, then Add past doses above the Time field. You can also open Quick log dose (+) and choose Add past doses there.',
    'help.past-doses.open.alt': 'The History form, with Add past doses just above Time.',
    'help.past-doses.medication.title': 'Enter the medication',
    'help.past-doses.medication.body':
        'Choose the medication and how you used it. Enter the dose or the patch’s release rate. If you know how long you wore the patch, enter the wear duration. Tap Next.',
    'help.past-doses.schedule.title': 'Set dates and frequency',
    'help.past-doses.schedule.dates':
        'Set First day and Last day to the range you want to fill. Both dates are included. Dose times use your device’s time zone.',
    'help.past-doses.schedule.frequency':
        'For daily medication, enter 1 in Repeat every (days) and add a time for each daily dose. For a dose every third day, enter 3 and one starting time. Half-day intervals such as 3.5 are also accepted.',
    'help.past-doses.schedule.periods':
        'If your medication, dose, or schedule changed, tap Add another period. End the old period on its last applicable date and start the next on its first. Leave a gap between periods to represent a break.',
    'help.past-doses.schedule.alt': 'Example period with a first day, last day, interval, and dose time filled in.',
    'help.past-doses.review.title': 'Check what will be added',
    'help.past-doses.review.occurrences':
        'Tap Review doses, then Inspect occurrences. Check the count and dates. Matching doses already in History are skipped, as are dose times still in the future.',
    'help.past-doses.review.overlaps':
        'Possible conflict means the dose overlaps an existing record or another period. The wizard skips it by default. Choose Include anyway only if you took two separate doses. Choose Skip conflict to undo that choice. To leave out a dose that is ready to add, choose Omit dose.',
    'help.past-doses.review.patches':
        'For patches, use Set removal time if you know when a patch came off. Each patch needs a wear duration or a removal time before it can be saved. If a warning says earlier choices were cleared, check those entries again before saving.',
    'help.past-doses.review.alt': 'The review shows the dose count, a possible conflict, and Inspect occurrences.',
    'help.past-doses.save.title': 'Save, check History, or undo',
    'help.past-doses.save.body':
        'Tap Save doses, then View History. The new entries are marked Reconstructed. The app can use them to estimate levels and compare estimates with your lab results.',
    'help.past-doses.save.undo':
        'Use Undo on the success screen to remove the batch you just saved. After leaving that screen, you can edit or remove individual entries in History.',
    'help.past-doses.save.alt': 'The success screen with Undo and View History.',
    'help.past-doses.reference.title': 'Today’s doses and troubleshooting',
    'help.past-doses.reference.today':
        'Use regular dose logging for doses you took today. Today’s schedule, reminders, widgets, and supply counts follow individually logged doses.',
    'help.past-doses.reference.troubleshoot':
        'If the review won’t open, check the date order and make sure the dose times are valid and distinct. Break long ranges into smaller batches if you reach the entry limit. If your records changed while the wizard was open, tap Refresh review and check again.',
};

export type PastDosesHelpCopyKey = keyof typeof EN_PAST_DOSES_HELP_COPY;

// This article is bundled with the lazy Help page.
export const PAST_DOSES_HELP_COPY = {
    en: EN_PAST_DOSES_HELP_COPY,
    de: {
        'help.past-doses.intro':
            'Mit diesem Assistenten kannst du Lücken im Verlauf anhand des Zeitplans füllen, nach dem du dein Medikament angewendet hast. Du kannst jeden Eintrag vor dem Speichern prüfen. Die Screenshots zeigen Beispieleinträge.',
        'help.past-doses.open.title': 'Assistenten öffnen',
        'help.past-doses.open.body':
            'Wähle im „Verlauf“ zuerst „Dosis hinzufügen“ und dann „Frühere Einnahmen nachtragen“ über dem Feld „Zeitpunkt“. Du kannst auch „Dosis schnell eintragen“ (+) öffnen und dort „Frühere Einnahmen nachtragen“ wählen.',
        'help.past-doses.open.alt': 'Formular im Verlauf mit „Frühere Einnahmen nachtragen“ direkt über „Zeitpunkt“.',
        'help.past-doses.medication.title': 'Medikament eingeben',
        'help.past-doses.medication.body':
            'Wähle das Medikament und die Anwendungsart. Gib die Dosis oder bei einem Pflaster die Abgaberate ein. Wenn du weißt, wie lange du das Pflaster getragen hast, trage auch die Tragedauer ein. Tippe auf „Weiter“.',
        'help.past-doses.schedule.title': 'Zeitraum und Häufigkeit festlegen',
        'help.past-doses.schedule.dates':
            'Wähle unter „Erster Tag“ und „Letzter Tag“ den Zeitraum, den du nachtragen möchtest. Beide Tage zählen mit. Für die Anwendungszeiten gilt die Zeitzone deines Geräts.',
        'help.past-doses.schedule.frequency':
            'Wenn du das Medikament täglich angewendet hast, gib im Feld „Wiederholung alle (Tage)“ 1 ein und füge für jede Anwendung am Tag eine Uhrzeit hinzu. Hast du es alle drei Tage angewendet, gib 3 und eine Startzeit ein. Für das Intervall sind auch Werte in Halbtagsschritten möglich, zum Beispiel 3,5.',
        'help.past-doses.schedule.periods':
            'Wenn sich das Medikament, die Dosis oder der Zeitplan geändert hat, tippe auf „Weiteren Zeitraum hinzufügen“. Wähle als Ende des alten Zeitraums den letzten Tag mit den bisherigen Angaben und als Beginn des neuen den ersten Tag mit den geänderten Angaben. Eine Pause kannst du durch eine Lücke zwischen den Zeiträumen abbilden.',
        'help.past-doses.schedule.alt': 'Beispielzeitraum mit erstem und letztem Tag, Intervall und Anwendungszeit.',
        'help.past-doses.review.title': 'Einträge vor dem Hinzufügen prüfen',
        'help.past-doses.review.occurrences':
            'Tippe auf „Anwendungen prüfen“ und dann auf „Einzelne Einträge ansehen“. Prüfe die Anzahl und die Daten. Der Assistent überspringt Anwendungen, die bereits so im Verlauf stehen oder deren Zeitpunkt noch in der Zukunft liegt.',
        'help.past-doses.review.overlaps':
            '„Möglicher Konflikt“ bedeutet, dass sich die Anwendung mit einem vorhandenen Eintrag oder einem anderen Zeitraum überschneidet. Die App überspringt diesen Eintrag automatisch. Wähle „Trotzdem hinzufügen“ nur, wenn du das Medikament tatsächlich zweimal angewendet hast. Mit „Konflikt überspringen“ machst du diese Auswahl rückgängig. Mit „Anwendung auslassen“ kannst du einen Eintrag weglassen, der sonst hinzugefügt würde.',
        'help.past-doses.review.patches':
            'Wenn du weißt, wann das Pflaster entfernt wurde, wähle „Entfernungszeit festlegen“. Zum Speichern braucht jedes Pflaster eine Tragedauer oder eine Entfernungszeit. Wenn eine Warnung meldet, dass deine Auswahl zurückgesetzt wurde, prüfe die betroffenen Einträge erneut.',
        'help.past-doses.review.alt':
            'Prüfansicht mit der Anzahl der Anwendungen, einem möglichen Konflikt und „Einzelne Einträge ansehen“.',
        'help.past-doses.save.title': 'Speichern, Verlauf prüfen oder rückgängig machen',
        'help.past-doses.save.body':
            'Tippe auf „Anwendungen speichern“ und dann auf „Verlauf ansehen“. Die neuen Einträge sind als „Nachgetragen“ gekennzeichnet. Die App kann damit Hormonspiegel schätzen und die Schätzungen mit deinen Laborwerten vergleichen.',
        'help.past-doses.save.undo':
            'Tippe in der Speicherbestätigung auf „Rückgängig“, um alle gerade gespeicherten Einträge zu entfernen. Nach dem Verlassen dieser Ansicht kannst du einzelne Einträge im Verlauf bearbeiten oder löschen.',
        'help.past-doses.save.alt': 'Speicherbestätigung mit „Rückgängig“ und „Verlauf ansehen“.',
        'help.past-doses.reference.title': 'Heutige Dosen und Hilfe bei Problemen',
        'help.past-doses.reference.today':
            'Erfasse Dosen, die du heute angewendet hast, wie gewohnt einzeln. Der Status im heutigen Zeitplan, Erinnerungen, Widgets und die Vorratsanzeige richten sich nach den einzeln erfassten Dosen.',
        'help.past-doses.reference.troubleshoot':
            'Wenn sich die Prüfung nicht öffnen lässt, kontrolliere die Reihenfolge der Daten. Achte darauf, dass die Anwendungszeiten gültig sind und sich unterscheiden. Wenn du die Höchstzahl an Einträgen erreichst, teile längere Datumsbereiche in kleinere auf. Wenn sich deine Einträge geändert haben, während der Assistent geöffnet war, tippe auf „Prüfung aktualisieren“ und prüfe die Einträge erneut.',
    },
    tr: {
        'help.past-doses.intro':
            'Bu sihirbazla, ilacınızı daha önce kullandığınız düzene göre “Geçmiş” bölümündeki eksik kayıtları tamamlayabilirsiniz. Kaydetmeden önce her kaydı kontrol edebilirsiniz. Ekran görüntülerinde örnek kayıtlar yer alır.',
        'help.past-doses.open.title': 'Sihirbazı açma',
        'help.past-doses.open.body':
            '“Geçmiş” bölümünde “Doz ekle”yi, ardından “Saat” alanının üstündeki “Geçmiş dozları ekle”yi seçin. “Hızlı doz ekle” (+) düğmesini kullanıp oradan da “Geçmiş dozları ekle”yi seçebilirsiniz.',
        'help.past-doses.open.alt': 'Geçmiş formunda “Saat” alanının hemen üstünde “Geçmiş dozları ekle” seçeneği.',
        'help.past-doses.medication.title': 'İlaç bilgilerini girme',
        'help.past-doses.medication.body':
            'İlacı ve nasıl uyguladığınızı seçin. Dozu veya bant için salım hızını girin. Bandı ne kadar süre taktığınızı biliyorsanız bu süreyi de girin. “İleri” düğmesine dokunun.',
        'help.past-doses.schedule.title': 'Tarihleri ve sıklığı belirleme',
        'help.past-doses.schedule.dates':
            'Kayıt eklemek istediğiniz aralığı “İlk gün” ve “Son gün” alanlarında belirtin. Her iki tarih de aralığa dahildir. Doz saatleri cihazınızın saat dilimine göre belirlenir.',
        'help.past-doses.schedule.frequency':
            'İlacı her gün kullandıysanız “Tekrar aralığı (gün)” alanına 1 yazın ve gün içindeki her doz için bir saat ekleyin. İlacı üç günde bir kullandıysanız 3 yazın ve bir başlangıç saati girin. Bu alan 3,5 gibi yarım gün içeren aralıkları da kabul eder.',
        'help.past-doses.schedule.periods':
            'İlacınız, dozunuz veya kullanım düzeniniz değiştiyse “Başka dönem ekle”ye dokunun. Eski dönemi önceki düzenin geçerli olduğu son günde bitirin. Yeni döneme yeni düzenin geçerli olduğu ilk günden başlayın. Ara verdiyseniz dönemler arasında boşluk bırakın.',
        'help.past-doses.schedule.alt': 'İlk gün, son gün, tekrar aralığı ve doz saati girilmiş örnek bir dönem.',
        'help.past-doses.review.title': 'Eklenecek kayıtları kontrol etme',
        'help.past-doses.review.occurrences':
            '“Dozları gözden geçir”e, ardından “Dozları tek tek incele”ye dokunun. Doz sayısını ve tarihleri kontrol edin. Geçmişte zaten kayıtlı olan aynı dozlar ve zamanı henüz gelmemiş dozlar atlanır.',
        'help.past-doses.review.overlaps':
            '“Olası çakışma”, dozun bir kayıtla veya başka bir dönemle çakıştığını gösterir. Uygulama bu kaydı varsayılan olarak atlar. Gerçekten iki ayrı doz aldıysanız “Yine de ekle”yi seçin. Bu seçimi geri almak için “Çakışan dozu atla”yı seçin. Normalde eklenecek bir dozu atlamak için “Bu dozu atla”yı seçin.',
        'help.past-doses.review.patches':
            'Bandın ne zaman çıkarıldığını biliyorsanız “Çıkarma zamanı belirle”yi seçin. Her bant için takılı kaldığı süreyi veya çıkarma zamanını girmeniz gerekir. Bir uyarı önceki seçimlerin sıfırlandığını bildirirse kaydetmeden önce bu kayıtları tekrar kontrol edin.',
        'help.past-doses.review.alt':
            'İnceleme ekranında doz sayısı, olası bir çakışma ve “Dozları tek tek incele” düğmesi.',
        'help.past-doses.save.title': 'Kaydetme, geçmişi kontrol etme veya geri alma',
        'help.past-doses.save.body':
            '“Dozları kaydet”e, ardından “Geçmişi görüntüle”ye dokunun. Yeni kayıtlar “Sonradan kaydedildi” olarak işaretlenir. Uygulama bu kayıtları hormon düzeylerini tahmin etmek ve tahminleri tahlil sonuçlarınızla karşılaştırmak için kullanabilir.',
        'help.past-doses.save.undo':
            'Az önce kaydettiğiniz tüm kayıtları kaldırmak için kayıt onayı ekranında “Geri al”a dokunun. Bu ekrandan ayrıldıktan sonra geçmişteki kayıtları tek tek düzenleyebilir veya kaldırabilirsiniz.',
        'help.past-doses.save.alt': 'Kayıt onayı ekranında “Geri al” ve “Geçmişi görüntüle” düğmeleri.',
        'help.past-doses.reference.title': 'Bugünkü dozlar ve sorun giderme',
        'help.past-doses.reference.today':
            'Bugün aldığınız dozları her zamanki gibi tek tek kaydedin. Bugünkü plandaki doz durumu, hatırlatıcılar, widget’lar ve ilaç stok sayıları bu ayrı kayıtları esas alır.',
        'help.past-doses.reference.troubleshoot':
            'İnceleme açılmıyorsa tarihlerin sırasını kontrol edin. Doz saatlerinin geçerli ve birbirinden farklı olduğundan emin olun. Kayıt sınırına ulaşırsanız uzun tarih aralıklarını daha kısa parçalar hâlinde ekleyin. Sihirbaz açıkken kayıtlarınız değiştiyse “İncelemeyi yenile”ye dokunup tekrar kontrol edin.',
    },
    ru: {
        'help.past-doses.intro':
            'С помощью мастера можно заполнить пропуски в разделе «История» по графику, которого вы придерживались. Перед сохранением можно проверить каждую запись. На снимках экрана показаны примеры записей.',
        'help.past-doses.open.title': 'Открыть мастер',
        'help.past-doses.open.body':
            'В разделе «История» нажмите «Добавить дозу», затем «Добавить прошлые дозы» над полем «Время». Можно также открыть «Быстро записать дозу» (+) и выбрать там «Добавить прошлые дозы».',
        'help.past-doses.open.alt':
            'Форма в разделе «История» с кнопкой «Добавить прошлые дозы» прямо над полем «Время».',
        'help.past-doses.medication.title': 'Указать препарат',
        'help.past-doses.medication.body':
            'Выберите препарат и способ применения. Введите дозу или скорость высвобождения для пластыря. Если помните, сколько носили пластырь, укажите длительность ношения. Нажмите «Далее».',
        'help.past-doses.schedule.title': 'Задать даты и частоту приёма',
        'help.past-doses.schedule.dates':
            'В полях «Первый день» и «Последний день» укажите период, за который хотите добавить записи. Обе даты входят в этот период. Время приёма указывается в часовом поясе вашего устройства.',
        'help.past-doses.schedule.frequency':
            'Если вы применяли препарат ежедневно, введите 1 в поле «Интервал между дозами (дни)» и добавьте время для каждой дозы в течение дня. Если вы применяли препарат раз в три дня, введите 3 и укажите одно начальное время приёма. В этом поле допустимы и интервалы с шагом в полдня, например 3,5.',
        'help.past-doses.schedule.periods':
            'Если препарат, доза или график изменились, нажмите «Добавить ещё один период». Закончите старый период последним днём прежнего режима и начните следующий с первого дня нового режима. Если был перерыв, оставьте между периодами промежуток.',
        'help.past-doses.schedule.alt': 'Пример периода с датами начала и окончания, интервалом и временем приёма.',
        'help.past-doses.review.title': 'Проверить записи перед добавлением',
        'help.past-doses.review.occurrences':
            'Нажмите «Проверить дозы», затем «Посмотреть отдельные дозы». Проверьте количество доз и даты. Мастер пропустит дозы, которые уже есть в истории, и дозы, время которых ещё не наступило.',
        'help.past-doses.review.overlaps':
            'Пометка «Возможное совпадение» означает, что доза пересекается с записью или с другим периодом. По умолчанию такая доза пропускается. Выберите «Всё равно включить», только если вы действительно приняли две отдельные дозы. Чтобы отменить этот выбор, нажмите «Пропустить совпадающую дозу». Чтобы исключить дозу, которая иначе была бы добавлена, выберите «Пропустить дозу».',
        'help.past-doses.review.patches':
            'Если знаете, когда сняли пластырь, выберите «Указать время снятия». Чтобы сохранить запись о пластыре, укажите длительность ношения или время снятия. Если появилось предупреждение о сбросе прежнего выбора, проверьте эти записи ещё раз перед сохранением.',
        'help.past-doses.review.alt':
            'На экране проверки показаны число доз, возможное совпадение и кнопка «Посмотреть отдельные дозы».',
        'help.past-doses.save.title': 'Сохранить, проверить историю или отменить добавление',
        'help.past-doses.save.body':
            'Нажмите «Сохранить дозы», затем «Открыть историю». Новые записи помечены как «Восстановлено». Приложение может использовать их, чтобы оценить уровень гормонов и сравнить расчётные значения с результатами ваших анализов.',
        'help.past-doses.save.undo':
            'На экране подтверждения сохранения нажмите «Отменить», чтобы удалить все записи, которые вы только что сохранили. После выхода с этого экрана можно редактировать или удалять отдельные записи в истории.',
        'help.past-doses.save.alt': 'Экран после сохранения с кнопками «Отменить» и «Открыть историю».',
        'help.past-doses.reference.title': 'Сегодняшние дозы и решение проблем',
        'help.past-doses.reference.today':
            'Записывайте дозы, которые вы приняли сегодня, по одной, как обычно. Статус доз в графике на сегодня, напоминания, виджеты и счётчик остатка учитывают дозы, записанные по отдельности.',
        'help.past-doses.reference.troubleshoot':
            'Если экран проверки не открывается, проверьте порядок дат. Убедитесь, что для каждой дозы указано допустимое время и значения не повторяются. Если достигнут лимит записей, разделите длинный диапазон дат на несколько коротких. Если записи изменились, пока мастер был открыт, нажмите «Обновить результаты проверки» и проверьте их ещё раз.',
    },
    uk: {
        'help.past-doses.intro':
            'Цей майстер допоможе заповнити пропуски в розділі «Історія» за графіком, якого ви дотримувалися. Перед збереженням можна перевірити кожен запис. На знімках екрана показано приклади записів.',
        'help.past-doses.open.title': 'Відкрити майстер',
        'help.past-doses.open.body':
            'У розділі «Історія» натисніть «Додати дозу», а тоді «Додати минулі дози» над полем «Час». Також можна відкрити «Швидко записати дозу» (+) й вибрати там «Додати минулі дози».',
        'help.past-doses.open.alt': 'Форма в розділі «Історія» з кнопкою «Додати минулі дози» над полем «Час».',
        'help.past-doses.medication.title': 'Ввести дані про препарат',
        'help.past-doses.medication.body':
            'Виберіть препарат і спосіб застосування. Введіть дозу або швидкість вивільнення для пластиру. Якщо пам’ятаєте, скільки носили пластир, укажіть тривалість носіння. Натисніть «Далі».',
        'help.past-doses.schedule.title': 'Вибрати дати й частоту прийому',
        'help.past-doses.schedule.dates':
            'У полях «Перший день» і «Останній день» укажіть період, за який хочете додати записи. Обидві дати входять до цього періоду. Час прийому вказується в часовому поясі вашого пристрою.',
        'help.past-doses.schedule.frequency':
            'Якщо ви застосовували препарат щодня, введіть 1 у полі «Інтервал між дозами (дні)» й додайте час для кожної дози протягом дня. Якщо застосовували препарат раз на три дні, введіть 3 і вкажіть один початковий час прийому. У це поле можна вводити й значення з кроком у пів дня, наприклад 3,5.',
        'help.past-doses.schedule.periods':
            'Якщо препарат, доза чи графік змінилися, натисніть «Додати ще один період». Завершіть попередній період останнім днем старого режиму. Наступний період почніть із першого дня нового режиму. Якщо була перерва, залиште проміжок між періодами.',
        'help.past-doses.schedule.alt': 'Приклад періоду з датами початку й завершення, інтервалом і часом прийому.',
        'help.past-doses.review.title': 'Перевірити записи перед додаванням',
        'help.past-doses.review.occurrences':
            'Натисніть «Перевірити дози», а потім «Переглянути окремі дози». Перевірте кількість доз і дати. Майстер пропускає дози, які вже є в історії, і дози, час яких іще не настав.',
        'help.past-doses.review.overlaps':
            'Позначка «Можливий збіг» означає, що доза перетинається із записом або з іншим періодом. За замовчуванням застосунок пропускає таку дозу. Вибирайте «Усе одно включити», лише якщо ви справді прийняли дві окремі дози. Щоб скасувати цей вибір, натисніть «Пропустити дозу зі збігом». Щоб не додавати дозу, яка інакше потрапила б до записів, виберіть «Пропустити дозу».',
        'help.past-doses.review.patches':
            'Якщо знаєте, коли зняли пластир, виберіть «Указати час зняття». Щоб зберегти запис про пластир, укажіть тривалість носіння або час зняття. Якщо побачите попередження, що попередній вибір скинуто, перевірте ці записи ще раз перед збереженням.',
        'help.past-doses.review.alt':
            'На екрані перевірки видно кількість доз, можливий збіг і кнопку «Переглянути окремі дози».',
        'help.past-doses.save.title': 'Зберегти, перевірити історію або скасувати додавання',
        'help.past-doses.save.body':
            'Натисніть «Зберегти дози», а потім «Переглянути історію». Нові записи мають позначку «Відновлено». Застосунок може використати їх, щоб оцінити рівень гормонів і порівняти розраховані значення з результатами ваших аналізів.',
        'help.past-doses.save.undo':
            'На екрані підтвердження збереження натисніть «Скасувати», щоб видалити всі записи, які ви щойно зберегли. Після виходу з цього екрана можна редагувати або видаляти окремі записи в історії.',
        'help.past-doses.save.alt': 'Екран після збереження з кнопками «Скасувати» й «Переглянути історію».',
        'help.past-doses.reference.title': 'Дози за сьогодні й усунення проблем',
        'help.past-doses.reference.today':
            'Дози, які ви прийняли сьогодні, записуйте по одній, як зазвичай. Стан доз у плані на сьогодні, нагадування, віджети й залишок препарату в застосунку залежать від доз, записаних окремо.',
        'help.past-doses.reference.troubleshoot':
            'Якщо екран перевірки не відкривається, перевірте порядок дат і переконайтеся, що час кожної дози має допустиме значення і ці значення не повторюються. Якщо досягли ліміту записів, поділіть довгий діапазон дат на кілька коротших. Якщо ваші записи змінилися, поки майстер був відкритий, натисніть «Оновити результати перевірки» й перевірте їх ще раз.',
    },
    zh: {
        'help.past-doses.intro':
            '用这个向导，可以按当时实际的用药安排，补上「记录」里遗漏的用药。保存前可以逐条核对。截图里显示的是示例记录。',
        'help.past-doses.open.title': '打开向导',
        'help.past-doses.open.body':
            '在「记录」里点「新增用药」，再点「给药时间」上方的「补录历史用药」。也可以点「快速记录用药」（+），再选「补录历史用药」。',
        'help.past-doses.open.alt': '「记录」里的表单，「补录历史用药」在「给药时间」正上方。',
        'help.past-doses.medication.title': '填写用药信息',
        'help.past-doses.medication.body':
            '选好当时用的药和用药方式，填入剂量或贴片的释放速率。如果记得贴片戴了多久，也填上佩戴时长。然后点「下一步」。',
        'help.past-doses.schedule.title': '设置日期和用药频率',
        'help.past-doses.schedule.dates':
            '把「开始日期」和「结束日期」设为要补录的日期范围，头尾两天都算在内。用药时间以设备的时区为准。',
        'help.past-doses.schedule.frequency':
            '如果当时每天用药，就在「每隔多少天用药」里填 1，再添加一天中每次用药的时间。如果当时每 3 天用一次药，就填 3，并添加一个起始用药时间。间隔也可以用半天为单位填写，例如 3.5。',
        'help.past-doses.schedule.periods':
            '如果当时换了药、调整了剂量或改了用药安排，点按「添加另一段用药」。把上一段的结束日期设为原安排的最后一天，把下一段的开始日期设为新安排的第一天。如果中间停过药，就在两段之间留出空档。',
        'help.past-doses.schedule.alt': '一段已填好开始日期、结束日期、间隔和用药时间的示例。',
        'help.past-doses.review.title': '核对要补录的记录',
        'help.past-doses.review.occurrences':
            '点按「核对用药记录」，再点按「查看每条记录」。核对记录条数和日期。「记录」里已有的相同用药，以及时间还没到的用药，都会自动跳过。',
        'help.past-doses.review.overlaps':
            '「可能冲突」表示这次用药与已有记录或另一段用药重叠。系统会自动跳过这条记录。只有确实用了两次药，才选「仍然纳入」。想撤回这个选择，就点「跳过冲突记录」。想排除原本会添加的一条记录，就点「略过这次用药」。',
        'help.past-doses.review.patches':
            '如果记得贴片是什么时候取下的，点「设置取下时间」。每片贴片要填佩戴时长或取下时间，才能保存。如果提示说之前的选择已重置，保存前再核对一遍这些记录。',
        'help.past-doses.review.alt': '核对界面显示待添加的用药条数、可能冲突和「查看每条记录」按钮。',
        'help.past-doses.save.title': '保存、查看记录或撤销',
        'help.past-doses.save.body':
            '点按「保存用药记录」，再点按「查看历史记录」。新增记录会标为「补录」。应用可以用这些记录估算激素水平，并将估算值与你的化验结果进行比较。',
        'help.past-doses.save.undo':
            '在保存成功的界面点按「撤销」，就能移除刚保存的整批记录。离开这个界面后，可以在「记录」里逐条编辑或删除。',
        'help.past-doses.save.alt': '保存成功的界面，显示「撤销」和「查看历史记录」。',
        'help.past-doses.reference.title': '今天的用药与问题排查',
        'help.past-doses.reference.today':
            '今天已经用过的药，请用常规方式逐次记录。今天的用药安排、提醒、小组件和药量库存都以逐次记录的用药为准。',
        'help.past-doses.reference.troubleshoot':
            '如果打不开核对界面，请检查日期的先后顺序，并确认用药时间有效且不重复。如果达到记录条数上限，就把较长的日期范围分成几批补录。如果使用向导时记录有变动，请点按「刷新核对结果」，再核对一次。',
    },
    'zh-TW': {
        'help.past-doses.intro':
            '你可以用這個精靈，依照當時實際的用藥時程，補齊「紀錄」中遺漏的用藥。儲存前可以逐筆核對。截圖裡顯示的是範例紀錄。',
        'help.past-doses.open.title': '開啟補登精靈',
        'help.past-doses.open.body':
            '在「紀錄」點選「新增用藥」，再點選「用藥時間」上方的「補登歷史用藥」。也可以點選「快速記錄用藥」（+），再選「補登歷史用藥」。',
        'help.past-doses.open.alt': '「紀錄」裡的表單，「補登歷史用藥」在「用藥時間」正上方。',
        'help.past-doses.medication.title': '填寫用藥資料',
        'help.past-doses.medication.body':
            '選好當時使用的藥物和用藥方式，填寫劑量或貼片的釋放速率。如果記得貼片貼了多久，也可以填上佩戴時長。接著點選「下一步」。',
        'help.past-doses.schedule.title': '設定日期和用藥頻率',
        'help.past-doses.schedule.dates':
            '把「開始日期」和「結束日期」設為想補登的日期範圍，頭尾兩天都算在內。用藥時間以裝置的時區為準。',
        'help.past-doses.schedule.frequency':
            '如果當時每天用藥，在「每隔幾天用藥」填 1，再加入一天中每次用藥的時間。如果當時每 3 天用一次藥，就填 3，並加入一個起始用藥時間。間隔也能以半天為單位填寫，例如 3.5。',
        'help.past-doses.schedule.periods':
            '如果當時換了藥，或劑量、用藥時程有變動，點選「新增另一段用藥」。前一段的結束日期設為原本安排的最後一天，下一段的開始日期設為新安排的第一天。如果中間暫停用藥，就在兩段之間空出那段日期。',
        'help.past-doses.schedule.alt': '一段已填好開始日期、結束日期、間隔和用藥時間的範例。',
        'help.past-doses.review.title': '核對要補登的紀錄',
        'help.past-doses.review.occurrences':
            '點選「核對用藥紀錄」，再點選「查看每筆紀錄」。核對筆數和日期。「紀錄」裡已經有的相同用藥，以及時間還沒到的用藥，都會自動略過。',
        'help.past-doses.review.overlaps':
            '「可能衝突」表示這次用藥和已有的紀錄或另一段用藥重疊。系統預設會略過這筆紀錄。只有確實用了兩次藥，才選「仍然納入」。要取消納入，請選「略過衝突紀錄」。想排除一筆原本會新增的紀錄，請選「略過這次用藥」。',
        'help.past-doses.review.patches':
            '如果記得貼片是什麼時候取下的，請選「設定取下時間」。每片貼片要有佩戴時長或取下時間才能儲存。如果畫面提示先前的選擇已重設，請在儲存前重新核對這些紀錄。',
        'help.past-doses.review.alt': '核對畫面顯示待新增的用藥筆數、可能衝突和「查看每筆紀錄」。',
        'help.past-doses.save.title': '儲存、查看紀錄或復原',
        'help.past-doses.save.body':
            '點選「儲存用藥紀錄」，再點選「查看歷史紀錄」。新增的紀錄會標為「補登」。App 可以用這些紀錄估算荷爾蒙濃度，並將估算值與你的檢驗結果比較。',
        'help.past-doses.save.undo':
            '在儲存成功的畫面點選「復原」，就能移除剛儲存的整批紀錄。離開這個畫面後，可以在「紀錄」裡逐筆編輯或刪除。',
        'help.past-doses.save.alt': '儲存成功的畫面，有「復原」和「查看歷史紀錄」。',
        'help.past-doses.reference.title': '今天的用藥和疑難排解',
        'help.past-doses.reference.today':
            '今天已經用過的藥，請用平常的方式逐筆記錄。今天的用藥時程、提醒、小工具和藥量庫存，都以逐筆記錄的用藥為準。',
        'help.past-doses.reference.troubleshoot':
            '如果打不開核對畫面，請檢查日期順序，並確認用藥時間有效且沒有重複。如果達到紀錄筆數上限，就把較長的日期範圍分成幾批補登。如果使用精靈時紀錄有變動，請點選「重新整理核對結果」，再核對一次。',
    },
    yue: {
        'help.past-doses.intro':
            '用呢個補記精靈，可以跟返你嗰陣實際嘅用藥安排，補返「記錄」入面漏咗嘅用藥紀錄。儲存之前可以逐項核對。截圖入面用嘅係示範紀錄。',
        'help.past-doses.open.title': '開補記精靈',
        'help.past-doses.open.body':
            '喺「記錄」撳「新增記錄」，再撳「給藥時間」上面嘅「補記以往用藥」。你亦可以撳「快速記錄用藥」（+），再揀「補記以往用藥」。',
        'help.past-doses.open.alt': '「記錄」嘅輸入畫面，「補記以往用藥」就喺「給藥時間」上面。',
        'help.past-doses.medication.title': '填用藥資料',
        'help.past-doses.medication.body':
            '揀返嗰陣用嘅藥同點樣用，填返劑量或者貼片嘅釋放速率。如果記得貼咗幾耐，可以填埋佩戴時長。填好就撳「下一步」。',
        'help.past-doses.schedule.title': '設定日期同用藥頻率',
        'help.past-doses.schedule.dates':
            '喺「開始日期」同「結束日期」揀想補記嘅日期範圍，頭尾嗰兩日都計。用藥時間跟你部裝置嘅時區。',
        'help.past-doses.schedule.frequency':
            '如果嗰陣日日都用藥，就喺「隔幾多日用一次」填 1，再加返一日入面每次用藥嘅時間。如果嗰陣每 3 日用一次，就填 3，再加一個起始用藥時間。間隔可以用半日做單位，例如填 3.5。',
        'help.past-doses.schedule.periods':
            '如果嗰陣轉過藥、改過劑量，或者用藥時間表有變，就撳「加另一段用藥」。上一段用舊安排嘅最後一日做結束日期，下一段用新安排嘅第一日做開始日期。如果中間停過藥，就喺兩段之間留返嗰段空檔。',
        'help.past-doses.schedule.alt': '一段用藥示範，填好咗開始日期、結束日期、間隔同用藥時間。',
        'help.past-doses.review.title': '核對準備加嘅紀錄',
        'help.past-doses.review.occurrences':
            '撳「核對用藥紀錄」，跟住撳「睇每項紀錄」。核對項目數目同日期。「記錄」入面已經有嘅相同用藥紀錄，同埋未到時間嘅用藥，都會自動跳過。',
        'help.past-doses.review.overlaps':
            '「可能撞期」即係今次用藥同已有紀錄或者另一段用藥重疊。程式預設會跳過呢項。確實用咗兩次藥先揀「照樣加入」。揀咗加入之後想改返，就撳「跳過撞期紀錄」。如果想略過一項本身會加嘅紀錄，就揀「略過今次用藥」。',
        'help.past-doses.review.patches':
            '如果記得塊貼片係幾時除低嘅，就撳「設定除貼片時間」。每塊貼片要填佩戴時長或者除低嘅時間先可以儲存。如果畫面話之前嘅選擇已經重設，儲存之前再核對返嗰啲紀錄。',
        'help.past-doses.review.alt': '核對畫面有準備加嘅用藥數目、可能撞期，同「睇每項紀錄」個掣。',
        'help.past-doses.save.title': '儲存、睇紀錄或者復原',
        'help.past-doses.save.body':
            '撳「儲存用藥紀錄」，跟住撳「睇用藥紀錄」。新加嘅紀錄會標做「補記」。個 app 可以用呢啲紀錄估算荷爾蒙水平，再將估算結果同你嘅檢驗結果比較。',
        'help.past-doses.save.undo':
            '喺儲存成功嘅畫面撳「復原」，就可以移除啱啱儲存嗰批紀錄。離開嗰個畫面之後，可以喺「記錄」逐項改或者刪除。',
        'help.past-doses.save.alt': '儲存成功嘅畫面，有「復原」同「睇用藥紀錄」。',
        'help.past-doses.reference.title': '今日用藥同常見問題',
        'help.past-doses.reference.today':
            '今日已經用咗嘅藥，就照平時咁逐次記低。今日嘅用藥時間表、提醒、小工具同藥物存量，都跟你逐次記低嘅用藥紀錄。',
        'help.past-doses.reference.troubleshoot':
            '如果開唔到核對畫面，睇下開始同結束日期嘅先後啱唔啱，再確認用藥時間有效，同埋冇重複。如果去到紀錄數目上限，就將長啲嘅日期範圍分開幾批補記。如果用緊精靈嗰陣紀錄有變動，就撳「更新核對結果」，再核對一次。',
    },
    ja: {
        'help.past-doses.intro':
            'このウィザードでは、当時の実際の投薬スケジュールに沿って、「記録」の抜けを補えます。保存前に1件ずつ確認できます。スクリーンショットには記録の例が表示されています。',
        'help.past-doses.open.title': 'ウィザードを開く',
        'help.past-doses.open.body':
            '「記録」で「投薬を追加」を選び、「投与時刻」の上にある「過去の投薬を追加」を選びます。「素早く服薬を記録」（+）を開いて「過去の投薬を追加」を選ぶこともできます。',
        'help.past-doses.open.alt': '「記録」の入力フォーム。「投与時刻」のすぐ上に「過去の投薬を追加」があります。',
        'help.past-doses.medication.title': '薬の情報を入力する',
        'help.past-doses.medication.body':
            '当時使った薬と使い方を選び、用量またはパッチの放出速度を入力します。パッチを貼っていた時間が分かれば、貼付期間も入力します。入力したら「次へ」をタップします。',
        'help.past-doses.schedule.title': '日付と間隔を設定する',
        'help.past-doses.schedule.dates':
            '補いたい期間の「開始日」と「終了日」を設定します。開始日と終了日の両方が含まれます。投薬時刻には端末のタイムゾーンが使われます。',
        'help.past-doses.schedule.frequency':
            '毎日薬を使っていた場合は、「投薬間隔（日）」に1を入力し、1日の中で薬を使った時刻をすべて追加します。3日ごとに使っていた場合は、3を入力し、最初の投薬時刻を1つ設定します。間隔は3.5のように半日単位でも入力できます。',
        'help.past-doses.schedule.periods':
            '使っていた薬や用量、投薬スケジュールが変わった場合は、「別の期間を追加」をタップします。前の期間の終了日には変更前のスケジュールの最終日を、新しい期間の開始日には変更後のスケジュールの初日を設定します。途中で薬の使用を休んだ時期があれば、期間と期間の間を空けておきます。',
        'help.past-doses.schedule.alt': '開始日、終了日、投薬間隔、投薬時刻を入力した期間の例。',
        'help.past-doses.review.title': '追加する記録を確認する',
        'help.past-doses.review.occurrences':
            '「投薬を確認」をタップし、次に「投薬を1件ずつ表示」をタップします。件数と日付を確認してください。「記録」にすでにある同じ投薬や、現在より後の時刻の投薬はスキップされます。',
        'help.past-doses.review.overlaps':
            '「重複の可能性あり」は、その投薬が既存の記録や別の期間の投薬と重なっている場合に表示されます。そのまま進むと、その項目はスキップされます。実際に薬を2回使った場合にだけ「そのまま追加」を選びます。追加の選択を取り消すには「重複の可能性がある投薬を除外」を選びます。通常なら追加される項目を外したい場合は「この投薬を除外」を選びます。',
        'help.past-doses.review.patches':
            'パッチをはがした時刻が分かっている場合は、「取り外し時刻を設定」を使います。パッチの記録を保存するには、貼付期間か取り外し時刻が必要です。前の選択がリセットされたとの警告が出たら、保存前に該当する項目を確認し直します。',
        'help.past-doses.review.alt': '確認画面に表示された追加件数、重複の可能性、「投薬を1件ずつ表示」ボタン。',
        'help.past-doses.save.title': '保存、記録の確認、取り消し',
        'help.past-doses.save.body':
            '「投薬を保存」をタップし、続けて「履歴を見る」をタップします。新しい記録には「後から記録」と表示されます。アプリはこれらの記録を使ってホルモン値を推定し、推定値を検査結果と比較できます。',
        'help.past-doses.save.undo':
            '保存完了画面で「取り消す」をタップすると、今保存した記録をまとめて削除できます。この画面を離れた後は、「記録」で1件ずつ編集や削除ができます。',
        'help.past-doses.save.alt': '「取り消す」と「履歴を見る」が表示された保存完了画面。',
        'help.past-doses.reference.title': '今日の投薬と困ったときの対処',
        'help.past-doses.reference.today':
            '今日使った薬は、通常の方法で1回ずつ記録してください。今日の投薬予定、リマインダー、ウィジェット、在庫数には、個別に記録した投薬が反映されます。',
        'help.past-doses.reference.troubleshoot':
            '確認画面が開かない場合は、日付の前後関係を確認し、投薬時刻が正しく入力され、重複していないかを確かめます。件数の上限に達した場合は、長い期間を区切って数回に分けて追加します。ウィザードを開いている間に記録が変わった場合は、「確認画面を更新」をタップして、もう一度確認します。',
    },
    ko: {
        'help.past-doses.intro':
            '‘지난 투약 추가’ 기능을 사용하면 당시 실제 투약 일정에 맞춰 ‘기록’에서 빠진 내역을 채울 수 있어요. 저장하기 전에 항목을 하나씩 확인할 수 있어요. 스크린샷에 나온 기록은 예시예요.',
        'help.past-doses.open.title': '지난 투약 추가 화면 열기',
        'help.past-doses.open.body':
            '‘기록’에서 ‘용량 추가’를 누른 뒤 ‘시간’ 위에 있는 ‘지난 투약 추가’를 누르세요. ‘빠른 복약 기록’(+)을 눌러 ‘지난 투약 추가’를 선택해도 돼요.',
        'help.past-doses.open.alt': '‘시간’ 바로 위에 ‘지난 투약 추가’가 있는 ‘기록’ 입력 화면.',
        'help.past-doses.medication.title': '약 정보 입력하기',
        'help.past-doses.medication.body':
            '어떤 약을 어떤 방법으로 사용했는지 선택하고 용량이나 패치의 방출 속도를 입력하세요. 패치를 얼마나 오래 붙였는지 기억나면 착용 기간도 입력하세요. 입력을 마치면 ‘다음’을 누르세요.',
        'help.past-doses.schedule.title': '날짜와 투약 간격 설정하기',
        'help.past-doses.schedule.dates':
            '채우려는 기간에 맞춰 ‘시작일’과 ‘종료일’을 설정하세요. 두 날짜가 모두 포함돼요. 투약 시각은 기기의 시간대를 기준으로 해요.',
        'help.past-doses.schedule.frequency':
            '매일 약을 사용했다면 ‘투약 간격(일)’에 1을 입력하고 하루에 약을 사용한 시각을 모두 추가하세요. 3일마다 사용했다면 3을 입력하고 시작 시각을 하나 추가하세요. 3.5처럼 반나절 단위의 간격도 입력할 수 있어요.',
        'help.past-doses.schedule.periods':
            '사용한 약이나 용량, 투약 일정이 바뀌었다면 ‘다른 기간 추가’를 누르세요. 이전 기간의 종료일은 이전 일정의 마지막 날로, 다음 기간의 시작일은 새 일정의 첫날로 설정하세요. 중간에 약 사용을 쉬었다면 그만큼 두 기간 사이를 비워 두세요.',
        'help.past-doses.schedule.alt': '시작일, 종료일, 투약 간격, 투약 시각을 입력한 기간 예시.',
        'help.past-doses.review.title': '추가할 기록 확인하기',
        'help.past-doses.review.occurrences':
            '‘투약 검토’를 누른 뒤 ‘투약 항목별로 보기’를 누르세요. 항목 수와 날짜를 확인하세요. ‘기록’에 같은 투약 내역이 있는 항목과 아직 투약 시각이 오지 않은 항목은 자동으로 건너뛰어요.',
        'help.past-doses.review.overlaps':
            '‘중복 가능성’은 기존 기록이나 다른 기간의 투약과 겹친다는 뜻이에요. 이런 항목은 기본적으로 제외돼요. 실제로 두 번 따로 약을 사용했을 때만 ‘그래도 포함’을 선택하세요. 포함을 취소하려면 ‘중복 가능 항목 제외’를 누르세요. 원래 추가될 항목을 빼고 싶다면 ‘이 투약 제외’를 선택하세요.',
        'help.past-doses.review.patches':
            '패치를 뗀 시각을 알고 있다면 ‘제거 시각 설정’을 누르세요. 패치 기록을 저장하려면 착용 기간이나 제거 시각이 필요해요. 이전 선택이 초기화됐다는 경고가 나오면 저장하기 전에 해당 항목을 다시 확인하세요.',
        'help.past-doses.review.alt': '추가할 투약 수, 중복 가능성, ‘투약 항목별로 보기’ 버튼이 표시된 검토 화면.',
        'help.past-doses.save.title': '저장, 기록 확인, 실행 취소',
        'help.past-doses.save.body':
            '‘투약 저장’을 누른 뒤 ‘기록 보기’를 누르세요. 새 항목에는 ‘추후 기록’이라고 표시돼요. 앱은 이 기록으로 호르몬 수치를 추정하고 추정값을 검사 결과와 비교할 수 있어요.',
        'help.past-doses.save.undo':
            '저장 완료 화면에서 ‘실행 취소’를 누르면 방금 저장한 항목을 한꺼번에 삭제할 수 있어요. 그 화면을 벗어난 뒤에는 ‘기록’에서 항목을 하나씩 수정하거나 삭제할 수 있어요.',
        'help.past-doses.save.alt': '‘실행 취소’와 ‘기록 보기’가 있는 저장 완료 화면.',
        'help.past-doses.reference.title': '오늘 투약과 문제 해결',
        'help.past-doses.reference.today':
            '오늘 사용한 약은 평소처럼 한 건씩 기록하세요. 오늘의 투약 일정, 알림, 위젯, 재고 수량은 개별 투약 기록을 기준으로 해요.',
        'help.past-doses.reference.troubleshoot':
            '검토 화면이 열리지 않으면 날짜 순서가 맞는지, 입력한 투약 시각이 올바르고 서로 다른지 확인하세요. 기록 수 한도에 도달하면 긴 날짜 범위를 나눠 여러 번에 걸쳐 추가하세요. ‘지난 투약 추가’ 화면을 열어 둔 동안 기록이 바뀌었다면 ‘검토 내용 새로고침’을 누르고 다시 확인하세요.',
    },
} satisfies Record<Lang, Record<PastDosesHelpCopyKey, string>>;
