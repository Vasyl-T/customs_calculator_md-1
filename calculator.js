document.addEventListener('DOMContentLoaded', function () {

    // =========================================================
    // 1. НАЛАШТУВАННЯ ТА DOM-ЕЛЕМЕНТИ
    // =========================================================

    const form = document.getElementById('customsDutyForm');
    const resultDiv = document.getElementById('result');
    const additionalQuestions = document.getElementById('additionalQuestions');

    const valueInput = document.getElementById('value');
    const currencySelect = document.getElementById('currency');
    const weightInput = document.getElementById('weight');

    const isFirstEntryGroup = document.getElementById('isFirstEntryGroup');
    const entryFrequencyGroup = document.getElementById('entryFrequencyGroup');
    const stayedLessThan24hGroup = document.getElementById('stayedLessThan24hGroup');

    const RATE_CACHE_KEY = 'customsCalculatorNBURates';
    const NBU_API_URL =
        'https://bank.gov.ua/NBUStatService/v1/statdirectory/exchange?json';

    const DUTY_RATE = 0.10;
    const VAT_RATE = 0.20;

    const AIR_LIMIT_EUR = 1000;
    const LAND_LIMIT_EUR = 500;
    const LAND_LIMIT_KG = 50;
    const VAT_SPECIAL_LIMIT_EUR = 50;
    const BUSINESS_CLEARANCE_LIMIT_EUR = 10000;
    const weightGroup = document.getElementById('weightGroup');

    let nbuRates = null;
    let rateSource = 'none'; // live | cache | none
    let rateDate = null;
    let rateRequestInProgress = false;

    // Зберігаємо відповіді користувача, які тимчасово
    // замінюються примусовими значеннями.
    let savedAnswers = null;


    // =========================================================
    // 2. ДОПОМІЖНІ ФУНКЦІЇ
    // =========================================================

    function roundToCents(amount) {
        return Math.round((amount + Number.EPSILON) * 100) / 100;
    }

    function formatMoney(amount, currency = 'UAH') {
        return new Intl.NumberFormat('uk-UA', {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2
        }).format(amount) + ' ' + currency;
    }

    function formatNumber(number, digits = 2) {
        return new Intl.NumberFormat('uk-UA', {
            minimumFractionDigits: digits,
            maximumFractionDigits: digits
        }).format(number);
    }

    function getNumericValue(element) {
        if (!element) return NaN;

        const normalized = String(element.value)
            .trim()
            .replace(/\s/g, '')
            .replace(',', '.');

        return normalized === '' ? NaN : Number(normalized);
    }

    function getRadioValue(name) {
        const selected = form.querySelector(
            `input[name="${name}"]:checked`
        );

        return selected ? selected.value : null;
    }

    function setRadioValue(name, value) {
        const radios = form.querySelectorAll(
            `input[name="${name}"]`
        );

        radios.forEach(radio => {
            radio.checked = radio.value === value;
        });
    }

    function setRadioDisabled(name, disabled) {
        const radios = form.querySelectorAll(
            `input[name="${name}"]`
        );

        radios.forEach(radio => {
            radio.disabled = disabled;
        });
    }

    function isAirEntry() {
        const entryType = getRadioValue('entryType');

        return ['air', 'aviation', 'plane'].includes(
            String(entryType || '').toLowerCase()
        );
    }

    function showElement(element, visible) {
        if (element) {
            element.style.display = visible ? '' : 'none';
        }
    }

    function getSelectedRate(currencyCode) {
        // Курс гривні до гривні.
        if (currencyCode === 'UAH') {
            return 1;
        }

        return nbuRates && nbuRates[currencyCode]
            ? nbuRates[currencyCode].rate
            : null;
    }

    function getValueInEur(value, currency) {
        const eurRate = getSelectedRate('EUR');

        if (!Number.isFinite(value) || value <= 0) {
            return null;
        }

        if (currency === 'EUR') {
            return value;
        }

        if (!eurRate) {
            return null;
        }

        if (currency === 'UAH') {
            return value / eurRate;
        }

        const currencyRate = getSelectedRate(currency);

        if (!currencyRate) {
            return null;
        }

        return value * currencyRate / eurRate;
    }


    // =========================================================
    // 3. КЕШУВАННЯ КУРСІВ НБУ
    // =========================================================

    function validateRatesObject(data) {
        if (
            !data ||
            typeof data !== 'object' ||
            !data.rates ||
            typeof data.rates !== 'object'
        ) {
            return false;
        }

        if (
            !data.rates.EUR ||
            typeof data.rates.EUR.rate !== 'number' ||
            !Number.isFinite(data.rates.EUR.rate) ||
            data.rates.EUR.rate <= 0
        ) {
            return false;
        }

        for (const [code, item] of Object.entries(data.rates)) {
            if (
                !/^[A-Z]{3}$/.test(code) ||
                !item ||
                typeof item.rate !== 'number' ||
                !Number.isFinite(item.rate) ||
                item.rate <= 0
            ) {
                return false;
            }
        }

        return true;
    }

    function loadCachedRates() {
        try {
            const cached = localStorage.getItem(RATE_CACHE_KEY);

            if (!cached) return false;

            const parsed = JSON.parse(cached);

            if (!validateRatesObject(parsed)) {
                return false;
            }

            nbuRates = parsed.rates;
            rateDate = parsed.rateDate || null;
            rateSource = 'cache';

            return true;

        } catch (error) {
            console.warn(
                'Не вдалося прочитати кеш курсів НБУ:',
                error
            );

            return false;
        }
    }

    function saveRatesToCache(rates, date) {
        try {
            const cacheData = {
                savedAt: new Date().toISOString(),
                rateDate: date,
                rates: rates
            };

            localStorage.setItem(
                RATE_CACHE_KEY,
                JSON.stringify(cacheData)
            );

        } catch (error) {
            console.warn(
                'Не вдалося зберегти курси НБУ:',
                error
            );
        }
    }

    async function fetchNBURates() {
        if (rateRequestInProgress) return;

        rateRequestInProgress = true;

        try {
            const response = await fetch(NBU_API_URL, {
                cache: 'no-store'
            });

            if (!response.ok) {
                throw new Error('Помилка отримання курсів НБУ');
            }

            const data = await response.json();

            if (!Array.isArray(data) || data.length === 0) {
                throw new Error('НБУ повернув порожній перелік курсів');
            }

            const freshRates = {};

            data.forEach(item => {
                if (
                    item.cc &&
                    typeof item.rate === 'number' &&
                    Number.isFinite(item.rate) &&
                    item.rate > 0
                ) {
                    freshRates[item.cc] = {
                        rate: item.rate,
                        exchangedate: item.exchangedate || null
                    };
                }
            });

            if (!freshRates.EUR) {
                throw new Error(
                    'У відповіді НБУ відсутній курс EUR'
                );
            }

            nbuRates = freshRates;
            rateDate = freshRates.EUR.exchangedate || null;
            rateSource = 'live';

            saveRatesToCache(nbuRates, rateDate);

            updateRateInformation();
            updateFormVisibility();
            calculateDutyAndVAT();

        } catch (error) {
            console.warn(
                'Не вдалося отримати актуальні курси НБУ:',
                error
            );

            if (nbuRates) {
                rateSource = 'cache';
            } else {
                rateSource = 'none';
            }

            updateRateInformation();
            updateFormVisibility();
            calculateDutyAndVAT();

        } finally {
            rateRequestInProgress = false;
        }
    }


    // =========================================================
    // 4. ІНФОРМАЦІЯ ПРО КУРС НБУ
    // =========================================================

    function updateRateInformation() {
        let rateInfo = document.getElementById('rateInformation');

        if (!rateInfo && resultDiv) {
            rateInfo = document.createElement('div');
            rateInfo.id = 'rateInformation';
            rateInfo.className = 'rate-information';

            resultDiv.appendChild(rateInfo);
        }

        if (!rateInfo) return;

        if (rateSource === 'live') {
            rateInfo.textContent =
                `Курси НБУ: ${rateDate || 'дата не зазначена'}. ` +
                'Отримано з офіційного джерела НБУ.';

        } else if (rateSource === 'cache') {
            rateInfo.textContent =
                `Використовується збережений курс НБУ від ` +
                `${rateDate || 'невідомої дати'}. ` +
                'Курс може бути застарілим.';

        } else {
            rateInfo.textContent =
                'Курс НБУ наразі недоступний. ' +
                'Розрахунок у гривнях неможливий.';
        }
    }


    // =========================================================
    // 5. СИНХРОНІЗАЦІЯ КРИТЕРІЇВ В'ЇЗДУ
    // =========================================================

    function synchronizeEntryCriteria() {
        const isFirstEntry = getRadioValue('isFirstEntry');

        if (isFirstEntry === 'no') {

            // Зберігаємо відповіді користувача лише один раз,
            // перед їх примусовою заміною.
            if (savedAnswers === null) {
                savedAnswers = {
                    frequency: getRadioValue('entryFrequency'),
                    stayed: getRadioValue('stayedLessThan24h')
                };
            }

            // Повторний в'їзд протягом однієї доби
            // автоматично означає більше одного в'їзду
            // протягом 72 годин та перебування за кордоном
            // менше 24 годин.

            setRadioValue('entryFrequency', 'more');
            setRadioValue('stayedLessThan24h', 'yes');

            setRadioDisabled('entryFrequency', true);
            setRadioDisabled('stayedLessThan24h', true);

        } else {

            // Після повернення до першого в'їзду
            // відновлюємо попередні відповіді користувача.

            if (savedAnswers !== null) {
                setRadioValue(
                    'entryFrequency',
                    savedAnswers.frequency
                );

                setRadioValue(
                    'stayedLessThan24h',
                    savedAnswers.stayed
                );

                savedAnswers = null;
            }

            setRadioDisabled('entryFrequency', false);
            setRadioDisabled('stayedLessThan24h', false);
        }
    }


    // =========================================================
    // 6. ВІДОБРАЖЕННЯ ПИТАНЬ
    // =========================================================

   function updateFormVisibility() {
    const airEntry = isAirEntry();

    const value = getNumericValue(valueInput);
    const weight = getNumericValue(weightInput);
    const currency = currencySelect
        ? currencySelect.value
        : 'EUR';

    const valueEur = getValueInEur(value, currency);

    const validValue = Number.isFinite(valueEur) && valueEur > 0;
    const validWeight = Number.isFinite(weight) && weight > 0;

    // Поле ваги потрібне тільки для наземного/водного переміщення.
    showElement(weightGroup, !airEntry);

    let firstEntryRelevant = false;
    let landCriteriaRelevant = false;

    if (validValue) {
        if (airEntry) {
            firstEntryRelevant = valueEur <= AIR_LIMIT_EUR;
        } else if (validWeight) {
            landCriteriaRelevant =
                valueEur <= LAND_LIMIT_EUR &&
                weight <= LAND_LIMIT_KG;

            firstEntryRelevant = landCriteriaRelevant;
        }
    }

    // Загальний контейнер питань.
    showElement(
        additionalQuestions,
        firstEntryRelevant
    );

    // Перший в'їзд: потрібен для обох типів пунктів,
    // але тільки в межах відповідних лімітів.
    showElement(
        isFirstEntryGroup,
        firstEntryRelevant
    );

    // Критерії 24/72 потрібні тільки для наземного/водного пункту.
    showElement(
        entryFrequencyGroup,
        landCriteriaRelevant
    );

    showElement(
        stayedLessThan24hGroup,
        landCriteriaRelevant
    );

    // Синхронізація тільки тоді, коли перший в'їзд релевантний.
    if (firstEntryRelevant) {
        synchronizeEntryCriteria();
    } else {
        // Не змінюємо відповіді користувача,
        // але не залишаємо приховані поля заблокованими.
        setRadioDisabled('entryFrequency', false);
        setRadioDisabled('stayedLessThan24h', false);
    }
}
    

    // =========================================================
    // 7. РОЗРАХУНОК ПОДАТКОВИХ БАЗ
    // =========================================================
    function validateEntryAnswers() {
    const airEntry = isAirEntry();

    const value = getNumericValue(valueInput);
    const weight = getNumericValue(weightInput);
    const currency = currencySelect.value;

    const valueEur = getValueInEur(value, currency);

    if (!Number.isFinite(valueEur) || valueEur <= 0) {
        return 'Вкажіть коректну фактурну вартість товарів.';
    }

    if (airEntry) {
        if (valueEur <= AIR_LIMIT_EUR) {
            if (getRadioValue('isFirstEntry') === null) {
                return 'Вкажіть, чи це ваш перший в’їзд в Україну протягом доби.';
            }
        }

        return null;
    }

    if (!Number.isFinite(weight) || weight <= 0) {
        return 'Вкажіть вагу товарів більше нуля.';
    }

    if (
        valueEur <= LAND_LIMIT_EUR &&
        weight <= LAND_LIMIT_KG
    ) {
        if (getRadioValue('isFirstEntry') === null) {
            return 'Вкажіть, чи це ваш перший в’їзд в Україну протягом доби.';
        }

        if (getRadioValue('stayedLessThan24h') === null) {
            return 'Вкажіть, чи перебували ви за межами України менше ніж 24 години.';
        }

        if (getRadioValue('entryFrequency') === null) {
            return 'Вкажіть частоту в’їзду протягом 72 годин.';
        }
    }

    return null;
}
    function calculateTaxBases(
        valueEur,
        comparisonValueEur,
        weight,
        airEntry
    ) {
        const isFirstEntry = getRadioValue('isFirstEntry');
        const entryFrequency = getRadioValue('entryFrequency');
        const stayedLessThan24h =
            getRadioValue('stayedLessThan24h');

        let dutyBaseEur = 0;
        let pureVatBaseEur = 0;
        let explanation = '';

        // -----------------------------------------------------
        // АВІАЦІЙНЕ ПЕРЕМІЩЕННЯ
        // -----------------------------------------------------

        if (airEntry) {

            if (comparisonValueEur > AIR_LIMIT_EUR) {
                const excess = Math.max(
                    valueEur - AIR_LIMIT_EUR,
                    0
                );

                dutyBaseEur = excess;
                pureVatBaseEur = excess;

                explanation =
                    `Вартість товарів перевищує авіаційний ` +
                    `неоподатковуваний ліміт 1 000 EUR ` +
                    `на ${formatNumber(excess)} EUR. ` +
                    `Мито та ПДВ нараховуються на суму перевищення.`;

            } else if (isFirstEntry === 'no') {

                dutyBaseEur = valueEur;
                pureVatBaseEur = valueEur;

                explanation =
                    'Здійснюється повторний в’їзд протягом однієї доби. ' +
                    'У межах авіаційного вартісного ліміту ' +
                    'товари підлягають оподаткуванню відповідно ' +
                    'до частини другої статті 374 МКУ.';

            } else {

                explanation =
                    'Вартість товарів не перевищує авіаційний ' +
                    'неоподатковуваний ліміт 1 000 EUR. ' +
                    'Підстав для нарахування митних платежів немає.';
            }

            return {
                dutyBaseEur,
                pureVatBaseEur,
                explanation
            };
        }


        // -----------------------------------------------------
        // НАЗЕМНЕ / ВОДНЕ ПЕРЕМІЩЕННЯ
        // -----------------------------------------------------

        const valueExcess = Math.max(
            valueEur - LAND_LIMIT_EUR,
            0
        );

        const weightExcess = Math.max(
            weight - LAND_LIMIT_KG,
            0
        );

        const weightBasedValue = weight > 0
            ? valueEur * (weightExcess / weight)
            : 0;

        const valueLimitExceeded =
            comparisonValueEur > LAND_LIMIT_EUR;

        const weightLimitExceeded =
            weight > LAND_LIMIT_KG;


        // -----------------------------------------------------
        // 7.1. Перевищено хоча б один ліміт
        // -----------------------------------------------------

        if (valueLimitExceeded || weightLimitExceeded) {

            // Методологічний підхід для одночасного
            // перевищення вартісного та вагового критеріїв:
            // обирається більша з двох величин.

            const taxableExcess = Math.max(
                valueExcess,
                weightBasedValue
            );

            dutyBaseEur = taxableExcess;
            pureVatBaseEur = taxableExcess;

            if (valueLimitExceeded && weightLimitExceeded) {

                explanation =
                    `Перевищено обидва критерії: вартісний ` +
                    `(500 EUR) та ваговий (50 кг). ` +
                    `Для розрахунку використано більшу з двох ` +
                    `розрахованих величин перевищення: ` +
                    `${formatNumber(taxableExcess)} EUR.`;

            } else if (valueLimitExceeded) {

                explanation =
                    `Фактурна вартість перевищує ліміт 500 EUR ` +
                    `на ${formatNumber(valueExcess)} EUR. ` +
                    `Оподатковується частина вартості понад ліміт.`;

            } else {

                explanation =
                    `Вага товарів перевищує ліміт 50 кг ` +
                    `на ${formatNumber(weightExcess)} кг. ` +
                    `Вартість оподатковуваної частини ` +
                    `визначена пропорційно до перевищення вагового ліміту.`;
            }

            return {
                dutyBaseEur,
                pureVatBaseEur,
                explanation
            };
        }


        // -----------------------------------------------------
        // 7.2. Вартість та вага в межах лімітів
        // -----------------------------------------------------

        // Повторний в'їзд протягом однієї доби:
        // мито 10% на всю фактурну вартість.

        if (isFirstEntry === 'no') {
            dutyBaseEur = valueEur;
        }

        // Спеціальна база ПДВ:
        // частина вартості понад 50 EUR,
        // якщо перебування за кордоном менше 24 годин
        // або в'їзд частіше одного разу протягом 72 годин.

        const specialVatCondition =
            stayedLessThan24h === 'yes' ||
            entryFrequency === 'more';

        if (specialVatCondition) {

            pureVatBaseEur = Math.max(
                valueEur - VAT_SPECIAL_LIMIT_EUR,
                0
            );

            if (isFirstEntry === 'no') {
                explanation =
                    'Повторний в’їзд протягом однієї доби. ' +
                    'Мито нараховується на всю фактурну вартість, ' +
                    'а база ПДВ визначається з урахуванням мита.';
            } else if (stayedLessThan24h === 'yes') {
                explanation =
                    'Вартість і вага товарів перебувають у межах ' +
                    'неоподатковуваних норм. Однак перебування ' +
                    'за межами України було менше 24 годин, ' +
                    'тому ПДВ нараховується на частину вартості понад 50 EUR.';
            } else {
                explanation =
                    'Вартість і вага товарів перебувають у межах ' +
                    'неоподатковуваних норм. Однак в' +
                    'їзд відбувається частіше одного разу протягом 72 годин, ' +
                    'тому ПДВ нараховується на частину вартості понад 50 EUR.';
            }

        } else {

            explanation =
                'Вартість і вага товарів перебувають у межах ' +
                'неоподатковуваних норм. Перебування за кордоном ' +
                'та частота в’їзду не створюють підстав для ' +
                'нарахування митних платежів.';
        }

        return {
            dutyBaseEur,
            pureVatBaseEur,
            explanation
        };
    }


    // =========================================================
    // 8. РОЗРАХУНОК МИТА ТА ПДВ
    // =========================================================

    function calculateDutyAndVAT() {
        if (!form || !resultDiv) return;

        const value = getNumericValue(valueInput);

        const currency = currencySelect
            ? currencySelect.value
            : 'EUR';

        const weight = getNumericValue(weightInput);
        const airEntry = isAirEntry();

        if (!Number.isFinite(value) || value <= 0) {
            resultDiv.innerHTML = '';
            updateRateInformation();
            return;
        }

        if (
            !airEntry &&
            (!Number.isFinite(weight) || weight <= 0)
        ) {
            resultDiv.innerHTML =
                '<p class="error">Для наземного або водного переміщення ' +
                'необхідно вказати вагу товарів більше нуля.</p>';

            updateRateInformation();
            return;
        }

        const valueEur = getValueInEur(value, currency);

        if (
            !Number.isFinite(valueEur) ||
            valueEur <= 0
        ) {
            resultDiv.innerHTML =
                '<p class="error">Неможливо визначити фактурну вартість ' +
                'у євро. Перевірте введені дані та доступність курсів НБУ.</p>';

            updateRateInformation();
            return;
        }

        // Округлення використовується для порівняння з порогами.
        // Точне valueEur зберігається для обчислення податкових баз.

        const comparisonValueEur = roundToCents(valueEur);
        
        //Перевірка обов'язкових відповідей
        //Якщо відповіді ще не заповнені, автоматичний розрахунок не виконується
        const validationError = validateEntryAnswers();
            if (validationError) {
                resultDiv.innerHTML = '';
                updateRateInformation();
                return;
            }

        // -----------------------------------------------------
        // 8.1. Понад 10 000 EUR
        // -----------------------------------------------------

        if (
            comparisonValueEur >
            BUSINESS_CLEARANCE_LIMIT_EUR
        ) {
            resultDiv.classList.remove('hidden');

            resultDiv.innerHTML = `
                <div class="result-warning">
                    <h3>
                        Такі товари підлягають декларуванню та митному оформленню з поданням митної декларації, передбаченої законодавством України для підприємств, а також дозволів (ліцензій), сертифікатів відповідності чи свідоцтв про визнання відповідності у випадках, установлених законодавством України для суб’єктів зовнішньоекономічної діяльності.
                    </h3>

                    <p>
                        Фактурна вартість товарів перевищує 10 000 EUR.
                        Цей калькулятор не призначений для такого випадку.
                    </p>

                    <p>
                        Товари оподатковуються ввізним митом за повними ставками Митного тарифу України і податком на додану вартість за ставкою, встановленою Податковим кодексом України.
                    </p>

                    <p>
                        Фактурна вартість:
                        <strong>${formatNumber(valueEur)} EUR</strong>.
                    </p>
                </div>
            `;

            updateRateInformation();
            return;
        }

        // -----------------------------------------------------
        // 8.2. Податкові бази
        // -----------------------------------------------------

        const taxBases = calculateTaxBases(
            valueEur,
            comparisonValueEur,
            weight,
            airEntry
        );

        const {
            dutyBaseEur,
            pureVatBaseEur,
            explanation
        } = taxBases;

        // -----------------------------------------------------
        // 8.3. Розрахунок у гривнях
        // -----------------------------------------------------

        const eurRate = getSelectedRate('EUR');

        let dutyBaseUah = null;
        let pureVatBaseUah = null;
        let vatBaseUah = null;

        let dutyUah = null;
        let vatUah = null;
        let totalPaymentUah = null;

        if (eurRate) {

            // Податкові бази конвертуються у гривні
            // без попереднього округлення EUR-баз.

            dutyBaseUah = dutyBaseEur * eurRate;
            pureVatBaseUah = pureVatBaseEur * eurRate;

            // Окреме округлення мита до копійок.

            dutyUah = roundToCents(
                dutyBaseUah * DUTY_RATE
            );

            // База ПДВ включає нараховане мито.

            vatBaseUah = pureVatBaseUah + dutyUah;

            // Окреме округлення ПДВ до копійок.

            vatUah = roundToCents(
                vatBaseUah * VAT_RATE
            );

            // Загальна сума — сума двох округлених платежів.

            totalPaymentUah = dutyUah + vatUah;
        }

        // -----------------------------------------------------
        // 8.4. Довідковий розрахунок у EUR
        // -----------------------------------------------------

        let dutyEur = null;
        let vatEur = null;
        let totalPaymentEur = null;

        if (currency === 'EUR' || eurRate) {

            dutyEur = roundToCents(
                dutyBaseEur * DUTY_RATE
            );

            const vatBaseEur = pureVatBaseEur + dutyEur;

            vatEur = roundToCents(
                vatBaseEur * VAT_RATE
            );

            totalPaymentEur = dutyEur + vatEur;
        }

        // -----------------------------------------------------
        // 8.5. Відображення
        // -----------------------------------------------------

        displayResults({
            valueEur,
            weight,
            airEntry,
            dutyBaseEur,
            pureVatBaseEur,
            explanation,
            dutyBaseUah,
            pureVatBaseUah,
            vatBaseUah,
            dutyUah,
            vatUah,
            totalPaymentUah,
            dutyEur,
            vatEur,
            totalPaymentEur
        });

        updateRateInformation();
    }


    // =========================================================
    // 9. ВІДОБРАЖЕННЯ РЕЗУЛЬТАТІВ
    // =========================================================

    function displayResults(data) {

        const {
            valueEur,
            weight,
            airEntry,
            dutyBaseEur,
            pureVatBaseEur,
            explanation,
            vatBaseUah,
            dutyUah,
            vatUah,
            totalPaymentUah,
            dutyEur,
            vatEur,
            totalPaymentEur
        } = data;

        resultDiv.classList.remove('hidden');

        let html = `
            <div class="calculation-result">

                <h3>Результат розрахунку</h3>

                <p>
                    Фактурна вартість:
                    <strong>${formatNumber(valueEur)} EUR</strong>
                </p>

                <p>
                    Спосіб переміщення:
                    <strong>
                        ${airEntry
                            ? 'авіаційний'
                            : 'наземний / водний'}
                    </strong>
                </p>
        `;

        if (!airEntry) {
            html += `
                <p>
                    Вага товарів:
                    <strong>${formatNumber(weight)} кг</strong>
                </p>
            `;
        }

        html += `
                <hr>

                <h4>Підстава розрахунку</h4>

                <p>${explanation}</p>

                <hr>

                <h4>Податкові бази</h4>

                <p>
                    База для нарахування мита:
                    <strong>${formatNumber(dutyBaseEur)} EUR</strong>
                </p>

                <p>
                    База ПДВ без урахування мита:
                    <strong>${formatNumber(pureVatBaseEur)} EUR</strong>
                </p>
        `;

        if (totalPaymentUah !== null) {

            html += `
                <hr>

                <h4>Митні платежі</h4>

                <p>
                    Ввізне мито (10%):
                    <strong>${formatMoney(dutyUah)}</strong>
                </p>

                <p>
                    База ПДВ у гривнях, включно з митом:
                    <strong>${formatMoney(vatBaseUah)}</strong>
                </p>

                <p>
                    ПДВ (20%):
                    <strong>${formatMoney(vatUah)}</strong>
                </p>

                <hr>

                <h3>
                    Загальна сума:
                    ${formatMoney(totalPaymentUah)}
                </h3>
            `;

        } else {

            html += `
                <div class="result-warning">
                    <p>
                        Курс EUR НБУ недоступний. Тому розрахунок
                        митних платежів у гривнях не виконано.
                    </p>
                </div>
            `;
        }

        if (totalPaymentEur !== null) {

            html += `
                <p class="secondary-result">
                    Довідковий еквівалент платежів:
                    ${formatMoney(dutyEur, 'EUR')} мита +
                    ${formatMoney(vatEur, 'EUR')} ПДВ =
                    <strong>
                        ${formatMoney(totalPaymentEur, 'EUR')}
                    </strong>
                </p>

                <p class="small-note">
                    Євровий еквівалент є орієнтовним.
                    Основний розрахунок митних платежів здійснюється у гривнях.
                </p>
            `;
        }

        html += `
                <div class="result-warning">
                    <p>
                        <strong>Зверніть увагу:</strong>
                        розрахунок є попереднім та інформаційним.
                        Для митного оформлення застосовуються фактичні
                        відомості про товари, документи та курси валют,
                        визначені законодавством на відповідну дату.
                    </p>
                </div>

            </div>
        `;

        resultDiv.innerHTML = html;
    }


    // =========================================================
    // 10. ОЧИЩЕННЯ ФОРМИ
    // =========================================================

    function clearForm() {

        // Скидаємо збережені відповіді перед очищенням.

        savedAnswers = null;

        form.reset();

        resultDiv.innerHTML = '';

        synchronizeEntryCriteria();
        updateFormVisibility();
        updateRateInformation();
    }


    // =========================================================
    // 11. КНОПКА ОЧИЩЕННЯ
    // =========================================================

    if (
        form &&
        !document.getElementById('clearFormButton')
    ) {
        const clearButton = document.createElement('button');

        clearButton.type = 'button';
        clearButton.id = 'clearFormButton';
        clearButton.textContent = 'Очистити форму';
        clearButton.className = 'clear-form-button';

        clearButton.addEventListener('click', clearForm);

        form.appendChild(clearButton);
    }


    // =========================================================
    // 12. ОБРОБНИКИ ПОДІЙ
    // =========================================================

    if (form) {

        form.addEventListener('submit', function (event) {
            event.preventDefault();

            updateFormVisibility();
            const validationError = validateEntryAnswers();
                if (validationError) {
                    resultDiv.innerHTML = `<p class="error">${validationError}</p>`;
                    return;
                }
            calculateDutyAndVAT();
        });

        form.addEventListener('change', function (event) {

            if (
                event.target.name === 'entryType' ||
                event.target.name === 'isFirstEntry'
            ) {
                updateFormVisibility();
                calculateDutyAndVAT();
                return;
            }

            if (
                event.target.name === 'entryFrequency' ||
                event.target.name === 'stayedLessThan24h'
            ) {
                calculateDutyAndVAT();
                return;
            }

            if (
                event.target === currencySelect ||
                event.target === valueInput ||
                event.target === weightInput
            ) {
                updateFormVisibility();
                calculateDutyAndVAT();
            }
        });

        form.addEventListener('input', function (event) {

            if (
                event.target === valueInput ||
                event.target === weightInput
            ) {
                updateFormVisibility();
                calculateDutyAndVAT();
            }
        });
    }

    if (currencySelect) {
        currencySelect.addEventListener(
            'change',
            function () {
                updateFormVisibility();
                calculateDutyAndVAT();
            }
        );
    }


    // =========================================================
    // 13. ПОЧАТКОВА ІНІЦІАЛІЗАЦІЯ
    // =========================================================

    // Спочатку завантажуємо кешовані курси.
    // Це дозволяє працювати без доступу до мережі.
    loadCachedRates();

    updateRateInformation();
        const p = new URLSearchParams(location.search);
            if (p.has('entry')) {
                setRadioValue('entryType', p.get('entry'));
                if (Number(p.get('value')) > 0) valueInput.value = p.get('value');
                if (Number(p.get('weight')) > 0) weightInput.value = p.get('weight');
                if (currencySelect) currencySelect.value = 'EUR';
                const last = p.get('last');
                setRadioValue('isFirstEntry', last === 'lt24' ? 'no' : 'yes');
                setRadioValue('entryFrequency', last === 'never' ? 'less' : 'more');
                setRadioValue('stayedLessThan24h', p.get('lt24abroad') === '1' ? 'yes' : 'no');
            }
    updateFormVisibility();
    // Потім намагаємося отримати актуальні курси НБУ.
    fetchNBURates();
    // =========================================================
    // 14. РЕЄСТРАЦІЯ SERVICE WORKER
    // =========================================================
    if ('serviceWorker' in navigator) {
        window.addEventListener('load', function () {
            navigator.serviceWorker
                .register('./pwabuilder-sw.js')

                .then(function (registration) {
                    console.log(
                        'Service Worker зареєстровано:',
                        registration.scope
                    );
                })
                .catch(function (error) {
                    console.warn(
                        'Помилка реєстрації Service Worker:',
                        error
                    );
                });
        });
    }
});
