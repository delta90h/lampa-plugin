/**
 * Плагин для Lampa: кнопка «Мой сервер» на странице фильма.
 * Ищет раздачи в своём Jackett и открывает выбранную в своём TorrServer.
 * Адреса и ключ берутся из настроек Lampa («Парсер» и «TorrServer»), в этом файле их нет.
 * Синтаксис ES5, чтобы работало на старых телевизорах.
 */
(function () {
    'use strict';

    if (window.my_server_plugin) return;
    window.my_server_plugin = true;

    var SEARCH_TIMEOUT = 60000;       // RuTracker.org может отвечать больше 20 секунд
    var CACHE_TIME = 10 * 60 * 1000;  // повторно трекеры не спрашиваем 10 минут
    var MAX_ITEMS = 100;

    var QUALITIES = [
        { title: 'Все' },
        { title: '4K', test: /2160p|\b4k\b|uhd/i },
        { title: '1080p', test: /1080[pi]/i },
        { title: '720p', test: /720p/i }
    ];

    // Буквы D, P, P2, L, A после «|» — так озвучку обозначают RuTor и MegaPeer
    var VOICE_TYPES = [
        { title: 'Дубляж', test: /\bdub\b|дубляж|дублирован/i, letters: /^d\d?$/ },
        { title: 'Многоголосая', test: /\bmvo\b|многоголос/i, letters: /^(p|l)$/ },
        { title: 'Двухголосая', test: /\bdvo\b|двухголос/i, letters: /^(p2|l2)$/ },
        { title: 'Авторская', test: /\bavo\b|авторск|одноголос/i, letters: /^(a|p1|l1)$/ },
        { title: 'Оригинал', test: /\borig(inal)?\b|оригинал/i }
    ];

    var STUDIOS = [
        { title: 'Red Head Sound', test: /red ?head ?sound|\brhs\b/i },
        { title: 'HDrezka Studio', test: /hd ?rezka/i },
        { title: 'LostFilm', test: /lost ?film/i },
        { title: 'NewStudio', test: /new ?studio/i },
        { title: 'NewComers', test: /new ?comers/i },
        { title: 'Jaskier', test: /jaskier/i },
        { title: 'TVShows', test: /tv ?shows/i },
        { title: 'Кубик в кубе', test: /кубик|\bkubik/i },
        { title: 'ViruseProject', test: /viruse ?project/i },
        { title: 'Dragon Money Studio', test: /dragon (money|studio)/i },
        { title: 'LE-Production', test: /\ble[- ]production/i },
        { title: 'WStudio', test: /\bw ?studio/i },
        { title: 'RuDub', test: /\brudub/i },
        { title: 'Pazl Voice', test: /pa[zs]l ?voice/i },
        { title: 'AlexFilm', test: /alex ?film/i },
        { title: 'BaibaKo', test: /baibako/i },
        { title: 'ColdFilm', test: /cold ?film/i },
        { title: 'IdeaFilm', test: /idea ?film/i },
        { title: 'Ozz', test: /\bozz\b/i },
        { title: 'MovieDalen', test: /movie ?dalen/i },
        { title: 'Paragraph Media', test: /paragraph ?media/i },
        { title: 'FOX', test: /\bfox\b/i },
        { title: 'Кураж-Бамбей', test: /кураж|kurazh/i },
        { title: 'Амедиа', test: /амедиа|\bamedia\b/i },
        { title: 'Пифагор', test: /пифагор/i },
        { title: 'Невафильм', test: /невафильм/i },
        { title: 'Синема УС', test: /синема ?ус/i },
        { title: 'Гоблин', test: /гоблин|пучков/i },
        { title: 'Гаврилов', test: /гаврилов/i },
        { title: 'Живов', test: /живов/i },
        { title: 'Володарский', test: /володарск/i },
        { title: 'Михалёв', test: /михал[её]в/i },
        { title: 'Сербин', test: /сербин/i }
    ];

    var ICON = '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">' +
        '<rect x="3" y="4" width="18" height="7" rx="2" stroke="currentColor" stroke-width="2"/>' +
        '<rect x="3" y="13" width="18" height="7" rx="2" stroke="currentColor" stroke-width="2"/>' +
        '<circle cx="7" cy="7.5" r="1.2" fill="currentColor"/><circle cx="7" cy="16.5" r="1.2" fill="currentColor"/></svg>';

    var cache = {};

    // Названия раздач приходят с чужих сайтов, поэтому показываем их только как текст
    function escapeHtml(text) {
        return String(text || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    }

    function jackett() {
        var two = Lampa.Storage.field('parser_use_link') === 'two';
        var url = Lampa.Storage.field(two ? 'jackett_url_two' : 'jackett_url');

        return {
            url: url ? Lampa.Utils.checkEmptyUrl(url).replace(/\/+$/, '') : '',
            key: Lampa.Storage.field(two ? 'jackett_key_two' : 'jackett_key') || ''
        };
    }

    function toContent() {
        Lampa.Controller.toggle('content');
    }

    // Один сайт бывает в Jackett двумя записями: Kinozal и Kinozal (M), NoNaMe Club и NoNaMe ClubL
    function trackerOf(item) {
        return String(item.Tracker || 'Без названия').replace(/\s*\(M\)$/, '').replace(/^NoNaMe ClubL$/, 'NoNaMe Club');
    }

    // Оставляет одну раздачу из одинаковых по названию и размеру
    function unique(items) {
        var seen = {};

        return items.filter(function (item) {
            var key = item.Title + '|' + item.Size;

            if (seen[key]) return false;

            return (seen[key] = true);
        });
    }

    // Убирает раздачи без ссылки и повторы внутри одного сайта, первыми ставит те, где больше раздающих
    function prepare(results) {
        var seen = {};

        return results.filter(function (item) {
            return item.MagnetUri || item.Link;
        }).sort(function (a, b) {
            return (b.Seeders || 0) - (a.Seeders || 0);
        }).filter(function (item) {
            var key = trackerOf(item) + '|' + item.Title + '|' + item.Size;

            if (seen[key]) return false;

            return (seen[key] = true);
        });
    }

    // «Дюна: Часть третья» и «Дюна. Часть Третья» должны совпасть
    function normalize(text) {
        return String(text || '').toLowerCase().replace(/ё/g, 'е').replace(/&/g, ' and ').replace(/['’`]/g, '')
            .replace(/[\s.,:;!?"«»“”„()\[\]{}|\/\\_+*~#–—-]+/g, ' ').trim().replace(/^(the|a|an) /, '');
    }

    // Что может идти сразу после названия: год, сезон, качество, сборник
    var AFTER_NAME = /^((19|20)\d\d|s\d+\S*|e\d+\S*|\d+ (сезон|season)|сезон|season|трилогия|дилогия|коллекция|антология|trilogy|collection|\d+[pi]|4k|uhd|hdr|web\S*|bd\S*|blu\S*|hdtv\S*|hdrip|dvd\S*|ts|tsrip|remux)( |$)/;

    function nameMatches(title, names) {
        // Названия на разных языках разделены «/» или «|», год и описание идут в скобках
        var head = title.split(/[\[(]/)[0].trim() || title;
        var parts = [head].concat(head.split(/\s[\/|]\s/), head.split(/[\/|]/)).map(normalize);

        return parts.some(function (part) {
            return names.some(function (name) {
                if (part === name) return true;

                return part.indexOf(name + ' ') === 0 && AFTER_NAME.test(part.slice(name.length + 1));
            });
        });
    }

    // Отсеивает одноимённые фильмы других лет. Раздачи без года не трогаем
    function yearMatches(title, year, serial) {
        var ranges = title.match(/\b(19|20)\d\d(\s?[-–]\s?(19|20)\d\d)?\b/g);

        if (!year || !ranges) return true;

        return ranges.some(function (range) {
            var years = range.match(/\d{4}/g);
            var from = +years[0], to = +(years[1] || years[0]);

            return serial ? to >= year - 1 : year >= from - 1 && year <= to + 1;
        });
    }

    // Музыка, игры и книги с тем же названием. Если указан видеоформат, раздачу не трогаем
    function notVideo(title) {
        return /\b(ost|soundtrack|flac|mp3|repack|fb2|epub|pdf)\b|саундтрек|аудиокниг/i.test(title) &&
            !/rip|web|remux|hdtv|dvd|blu-?ray|\d{3,4}[pi]\b|hevc|avc|[hx]\.?26[45]/i.test(title);
    }

    // Некоторые трекеры не понимают запрос и отдают просто свежие раздачи, поэтому проверяем сами
    function exact(movie, items) {
        var serial = isSerial(movie);
        var year = parseInt(movie.first_air_date || movie.release_date, 10) || 0;

        var names = [movie.title, movie.name, movie.original_title, movie.original_name].map(normalize).filter(Boolean);

        return items.filter(function (item) {
            return !notVideo(item.Title || '') && nameMatches(item.Title || '', names) && yearMatches(item.Title || '', year, serial);
        });
    }

    function voiceMatches(voice, title) {
        if (voice.test.test(title)) return true;

        return !!voice.letters && title.split('|').slice(1).some(function (part) {
            return part.split(',').some(function (word) {
                return voice.letters.test(word.trim().toLowerCase());
            });
        });
    }

    // Номера сезонов из названия: S2E1-8, S01-03, [S1-2], «2 сезон», «Сезон: 1-3». Если номера нет — пусто
    function seasonsOf(title) {
        var found = title.match(/(?:^|[^a-zа-яё\d])s(\d{1,2})(?!\d)(?:\s?[-–]\s?s?(\d{1,2})(?!\d))?/i) ||
            title.match(/(\d{1,2})(?:\s?[-–]\s?(\d{1,2}))?(?:-?й)? ?сезон/i) ||
            title.match(/(?:сезоны?|seasons?)[ :№]*(\d{1,2})(?!\d)(?:\s?[-–]\s?(\d{1,2})(?!\d))?/i);
        var list = [];

        if (found) {
            for (var n = +found[1]; n <= Math.max(+found[1], +(found[2] || 0)); n++) list.push(n);
        }

        return list;
    }

    function byQuality(items, quality) {
        var test = QUALITIES[quality].test;

        return test ? items.filter(function (item) { return test.test(item.Title); }) : items;
    }

    function bySeason(items, season) {
        return season ? items.filter(function (item) { return seasonsOf(item.Title).indexOf(season) >= 0; }) : items;
    }

    function byVoice(items, voice) {
        return voice ? items.filter(function (item) { return voiceMatches(voice, item.Title); }) : items;
    }

    function byTracker(items, tracker) {
        return tracker ? items.filter(function (item) { return trackerOf(item) === tracker; }) : items;
    }

    function isSerial(movie) {
        return !!(movie.original_name || movie.number_of_seasons);
    }

    function search(network, query, serial, success, fail) {
        var server = jackett();
        var id = server.url + '|' + serial + '|' + query;

        if (cache[id] && Date.now() - cache[id].time < CACHE_TIME) return success(cache[id].items);

        network.timeout(SEARCH_TIMEOUT);

        network.native(server.url + '/api/v2.0/indexers/all/results?apikey=' + encodeURIComponent(server.key) +
            '&Query=' + encodeURIComponent(query) + 
            // 8000 («прочее») нужно для RuTor, MegaPeer и torrent.by: раздел «фильмы» или «сериалы» они не указывают
            '&Category%5B%5D=' + (serial ? 5000 : 2000) + '&Category%5B%5D=8000', function (json) {
            if (!json || !json.Results) return fail();

            var items = prepare(json.Results);

            if (items.length) cache[id] = { time: Date.now(), items: items };

            success(items);
        }, fail);
    }

    // Выбранная сортировка запоминается в Lampa
    function bySize() {
        return Lampa.Storage.get('my_server_sort', 'seeders') === 'size';
    }

    function removeFilters() {
        $('.my-server-filters').remove();
    }

    // Кнопки фильтров в шапке окна, одна рядом с другой: [{name, value, onEnter}]
    function drawFilters(filters, onFocus) {
        var line = $('<div class="my-server-filters"></div>');

        filters.forEach(function (filter, index) {
            var button = $('<div class="simple-button simple-button--filter selector"><span></span><div></div></div>');

            button.find('span').text(filter.name);
            button.find('div').text(filter.value);

            button.on('hover:focus hover:hover', function () {
                onFocus(index);
            }).on('hover:enter', filter.onEnter);

            line.append(button);
        });

        removeFilters();
        $('.selectbox .selectbox__head').append(line);
    }

    /**
     * Окно со списком раздач.
     * view — выбранные фильтры: quality (номер в QUALITIES), season (номер), voice (озвучка), tracker (название), all (показать и неподходящие).
     * focus — имя кнопки фильтра, на которой оставить выделение. Без него выделяется первая раздача.
     */
    function showList(movie, items, view, focus) {
        var suitable = exact(movie, items);
        var hidden = unique(items).length - unique(suitable).length;
        var base = view.all ? items : suitable;
        var current = -1;

        var found = unique(filtered('')).sort(function (a, b) {
            return bySize() ? (b.Size || 0) - (a.Size || 0) : (b.Seeders || 0) - (a.Seeders || 0);
        }).slice(0, MAX_ITEMS);

        // Раздачи с учётом всех фильтров, кроме указанного
        function filtered(except) {
            var list = byQuality(base, except === 'quality' ? 0 : view.quality);

            if (except !== 'season') list = bySeason(list, view.season);
            if (except !== 'voice') list = byVoice(list, view.voice);
            if (except !== 'tracker') list = byTracker(list, view.tracker);

            return list;
        }

        // Открывает список заново с изменёнными фильтрами
        function change(changes, name) {
            var next = { quality: view.quality, season: view.season, voice: view.voice, tracker: view.tracker, all: view.all };

            for (var key in changes) next[key] = changes[key];

            Lampa.Select.hide();
            showList(movie, items, next, name);
        }

        // Окно с вариантами фильтра: [{title, count, value}]
        function choose(name, key, options) {
            Lampa.Select.hide();

            Lampa.Select.show({
                title: name,
                items: options.map(function (option) {
                    return {
                        title: option.title,
                        subtitle: 'Раздач: ' + option.count,
                        value: option.value,
                        selected: option.value === view[key]
                    };
                }),
                onBack: function () {
                    showList(movie, items, view, name);
                },
                onSelect: function (row) {
                    var changes = {};

                    changes[key] = row.value;
                    change(changes, name);
                }
            });
        }

        // Варианты считаем с учётом остальных фильтров. Пустые не показываем, кроме уже выбранного
        function notEmpty(key) {
            return function (option) {
                return option.count || option.value === view[key];
            };
        }

        var filters = [{
            name: 'Качество',
            value: QUALITIES[view.quality].title,
            onEnter: function () {
                choose('Качество', 'quality', QUALITIES.map(function (quality, index) {
                    return { title: quality.title, value: index, count: unique(byQuality(filtered('quality'), index)).length };
                }).filter(notEmpty('quality')));
            }
        }];

        var numbers = [];

        if (isSerial(movie)) {
            base.forEach(function (item) {
                seasonsOf(item.Title).forEach(function (number) {
                    if (numbers.indexOf(number) < 0) numbers.push(number);
                });
            });

            numbers.sort(function (a, b) { return a - b; });
        }

        if (numbers.length > 1 || view.season) {
            filters.push({
                name: 'Сезон',
                value: view.season ? String(view.season) : 'Все',
                onEnter: function () {
                    choose('Сезон', 'season', [{ title: 'Все', value: 0, count: unique(filtered('season')).length }].concat(numbers.map(function (number) {
                        return { title: number + ' сезон', value: number, count: unique(bySeason(filtered('season'), number)).length };
                    }).filter(notEmpty('season'))));
                }
            });
        }

        function voiceOptions(voices, list) {
            return voices.map(function (voice) {
                return { title: voice.title, value: voice, count: unique(byVoice(list, voice)).length };
            });
        }

        var hasVoices = VOICE_TYPES.concat(STUDIOS).some(function (voice) {
            return byVoice(base, voice).length;
        });

        if (hasVoices || view.voice) {
            filters.push({
                name: 'Озвучка',
                value: view.voice ? view.voice.title : 'Все',
                onEnter: function () {
                    var forVoice = filtered('voice');
                    var studios = voiceOptions(STUDIOS, forVoice).sort(function (a, b) { return b.count - a.count; });

                    choose('Озвучка', 'voice', [{ title: 'Все', value: null, count: unique(forVoice).length }]
                        .concat(voiceOptions(VOICE_TYPES, forVoice), studios).filter(notEmpty('voice')));
                }
            });
        }

        var trackers = [];

        base.forEach(function (item) {
            if (trackers.indexOf(trackerOf(item)) < 0) trackers.push(trackerOf(item));
        });

        if (trackers.length > 1 || view.tracker) {
            // Выбранный трекер оставляем в списке, даже если его раздачи скрыты
            if (view.tracker && trackers.indexOf(view.tracker) < 0) trackers.push(view.tracker);

            filters.push({
                name: 'Трекер',
                value: view.tracker || 'Все',
                onEnter: function () {
                    var forTracker = filtered('tracker');

                    choose('Трекер', 'tracker', [{ title: 'Все', value: '', count: unique(forTracker).length }]
                        .concat(trackers.map(function (tracker) {
                            return { title: tracker, value: tracker, count: unique(byTracker(forTracker, tracker)).length };
                        }).sort(function (a, b) { return b.count - a.count; })).filter(notEmpty('tracker')));
                }
            });
        }

        filters.push({
            name: 'Сортировка',
            value: bySize() ? 'размер' : 'раздающие',
            onEnter: function () {
                Lampa.Storage.set('my_server_sort', bySize() ? 'seeders' : 'size');
                change({}, 'Сортировка');
            }
        });

        if (hidden) {
            filters.push({
                name: 'Показаны',
                value: view.all ? 'все' : 'подходящие, скрыто ' + hidden,
                onEnter: function () {
                    change({ all: !view.all }, 'Показаны');
                }
            });
        }

        var rows = found.map(function (item, index) {
            return {
                title: escapeHtml(item.Title),
                subtitle: escapeHtml([
                    Lampa.Utils.bytesToSize(item.Size || 0),
                    'раздают: ' + (item.Seeders || 0),
                    item.Tracker
                ].join(' • ')),
                selected: index === 0,
                torrent: item
            };
        });

        if (!rows.length) rows.push({ title: 'Подходящих раздач нет', separator: true });

        Lampa.Select.show({
            title: 'Мой сервер',
            items: rows,
            fullsize: true,
            nomark: true,
            onFullDraw: function () {
                drawFilters(filters, function (index) {
                    current = index;
                });
            },
            onFocus: function () {
                current = -1;
            },
            onBack: function () {
                removeFilters();
                toContent();
            },
            onSelect: function (row) {
                removeFilters();
                play(movie, items, view, row.torrent);
            }
        });

        var buttons = $('.my-server-filters .selector');
        var controller = Lampa.Controller.enabled().controller;
        var close = controller.left;
        var up = controller.up;

        function focusButton(index) {
            Lampa.Controller.collectionFocus(buttons[index], $('.selectbox'));
        }

        // В обычном списке Lampa «влево» закрывает окно, а здесь стрелки ещё и ходят по кнопкам
        controller.left = function () {
            if (current > 0) focusButton(current - 1);
            else close();
        };

        controller.right = function () {
            if (current >= 0 && current < buttons.length - 1) focusButton(current + 1);
        };

        // Из списка «вверх» всегда приводит на первую кнопку, а не на ближайшую к середине
        controller.up = function () {
            var fromList = current < 0;

            up();

            if (fromList && current > 0) focusButton(0);
        };

        filters.forEach(function (filter, index) {
            if (filter.name === focus) focusButton(index);
        });
    }

    function play(movie, items, view, item) {
        // Возвращаем управление странице: на Android раздачу может открыть отдельное приложение
        toContent();

        Lampa.Torrent.start({
            title: item.Title,
            MagnetUri: item.MagnetUri,
            Link: item.Link,
            poster: movie.poster_path ? Lampa.Api.img(movie.poster_path) : (movie.img || '')
        }, movie);

        Lampa.Torrent.back(function () {
            showList(movie, items, view);
        });
    }

    function open(movie) {
        if (!jackett().url) return Lampa.Noty.show('Укажите адрес и ключ Jackett: Настройки → Парсер');

        var serial = isSerial(movie);
        var year = serial ? '' : String(movie.release_date || '').slice(0, 4);
        var network = new Lampa.Reguest();
        var cancelled = false;
        var queries = [];
        var collected = [];

        [movie.title || movie.name, movie.original_title || movie.original_name].forEach(function (name) {
            var query = name ? (name + ' ' + year).trim() : '';

            if (query && queries.indexOf(query) < 0) queries.push(query);
        });

        function finish() {
            Lampa.Loading.stop();
        }

        // Второе название пробуем, только если по первому нет подходящих: трекеры не любят частые запросы
        function next() {
            search(network, queries.shift(), serial, function (items) {
                if (cancelled) return;

                collected = prepare(collected.concat(items));

                if (!exact(movie, collected).length && queries.length) return next();

                finish();

                if (collected.length) showList(movie, collected, { quality: 0, season: 0, voice: null, tracker: '', all: false });
                else {
                    toContent();
                    Lampa.Noty.show('Ничего не найдено');
                }
            }, function () {
                if (cancelled) return;

                finish();
                toContent();
                Lampa.Noty.show('Jackett не ответил. Проверьте адрес и ключ: Настройки → Парсер');
            });
        }

        if (!queries.length) return Lampa.Noty.show('У фильма нет названия для поиска');

        Lampa.Loading.start(function () {
            cancelled = true;
            network.clear();
            finish();
            toContent();
        }, 'Ищу на моём сервере, это может занять до минуты');

        next();
    }

    function addButton(e) {
        if (e.type !== 'complite') return;

        var page = e.object.activity.render();

        if (page.find('.view--my-server').length) return;

        var button = $('<div class="full-start__button selector view--my-server">' + ICON + '<span>Мой сервер</span></div>');

        button.on('hover:enter', function () {
            open(e.data.movie);
        });

        // Первым в списке «Смотреть»; в старой Lampa общего списка нет, там ставим перед торрентами
        var list = page.find('.buttons--container');

        if (list.length) list.prepend(button);
        else page.find('.view--torrent').before(button);
    }

    function start() {
        $('head').append('<style>.my-server-filters{display:flex;flex-wrap:wrap;margin:1.2em -.6em .4em 0}' +
            '.my-server-filters .simple-button{margin:0 .6em .6em 0}' +
            '@media (max-width:480px){.my-server-filters{font-size:.88em}}</style>');

        // Окно выбора в Lampa общее: убираем свои кнопки, когда оно закрывается
        if (Lampa.Select.listener) Lampa.Select.listener.follow('hide', removeFilters);

        Lampa.Listener.follow('full', addButton);
    }

    if (window.appready) start();
    else {
        Lampa.Listener.follow('app', function (e) {
            if (e.type === 'ready') start();
        });
    }
})();
