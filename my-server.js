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

    // Убирает раздачи без ссылки и повторы, первыми ставит те, где больше раздающих
    function prepare(results) {
        var seen = {};

        return results.filter(function (item) {
            return item.MagnetUri || item.Link;
        }).sort(function (a, b) {
            return (b.Seeders || 0) - (a.Seeders || 0);
        }).filter(function (item) {
            var key = item.Title + '|' + item.Size;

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

    // Некоторые трекеры не понимают запрос и отдают просто свежие раздачи, поэтому проверяем сами
    function exact(movie, items) {
        var serial = isSerial(movie);
        var year = parseInt(movie.first_air_date || movie.release_date, 10) || 0;

        var names = [movie.title, movie.name, movie.original_title, movie.original_name].map(normalize).filter(Boolean);

        return items.filter(function (item) {
            return nameMatches(item.Title || '', names) && yearMatches(item.Title || '', year, serial);
        });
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
            '&Query=' + encodeURIComponent(query) + '&Category%5B%5D=' + (serial ? 5000 : 2000), function (json) {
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

    function showList(movie, items, quality, all) {
        var filter = QUALITIES[quality];
        var suitable = exact(movie, items);

        var found = (all ? items : suitable).filter(function (item) {
            return !filter.test || filter.test.test(item.Title);
        }).sort(function (a, b) {
            return bySize() ? (b.Size || 0) - (a.Size || 0) : (b.Seeders || 0) - (a.Seeders || 0);
        }).slice(0, MAX_ITEMS);

        var rows = [{ title: 'Качество: ' + filter.title, subtitle: 'Показано раздач: ' + found.length, choose: true }];

        rows.push({
            title: 'Сортировка: ' + (bySize() ? 'по размеру' : 'по раздающим'),
            subtitle: 'Нажмите, чтобы сортировать ' + (bySize() ? 'по раздающим' : 'по размеру'),
            sort: true
        });

        if (items.length > suitable.length) {
            rows.push(all ?
                { title: 'Показать только подходящие', subtitle: 'Раздач: ' + suitable.length, toggle: true } :
                { title: 'Показать всё найденное', subtitle: 'Скрыто с другим названием или годом: ' + (items.length - suitable.length), toggle: true });
        }

        found.forEach(function (item) {
            rows.push({
                title: escapeHtml(item.Title),
                subtitle: escapeHtml([
                    Lampa.Utils.bytesToSize(item.Size || 0),
                    'раздают: ' + (item.Seeders || 0),
                    item.Tracker
                ].join(' • ')),
                torrent: item
            });
        });

        Lampa.Select.show({
            title: 'Мой сервер',
            items: rows,
            fullsize: true,
            nomark: true,
            onBack: toContent,
            onSelect: function (row) {
                if (row.choose) chooseQuality(movie, items, quality, all);
                else if (row.sort) {
                    Lampa.Storage.set('my_server_sort', bySize() ? 'seeders' : 'size');
                    showList(movie, items, quality, all);
                }
                else if (row.toggle) showList(movie, items, quality, !all);
                else play(movie, items, quality, all, row.torrent);
            }
        });
    }

    function chooseQuality(movie, items, quality, all) {
        Lampa.Select.show({
            title: 'Качество',
            items: QUALITIES.map(function (q, index) {
                return { title: q.title, index: index, selected: index === quality };
            }),
            onBack: function () {
                showList(movie, items, quality, all);
            },
            onSelect: function (row) {
                showList(movie, items, row.index, all);
            }
        });
    }

    function play(movie, items, quality, all, item) {
        // Возвращаем управление странице: на Android раздачу может открыть отдельное приложение
        toContent();

        Lampa.Torrent.start({
            title: item.Title,
            MagnetUri: item.MagnetUri,
            Link: item.Link,
            poster: movie.poster_path ? Lampa.Api.img(movie.poster_path) : (movie.img || '')
        }, movie);

        Lampa.Torrent.back(function () {
            showList(movie, items, quality, all);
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

                if (collected.length) showList(movie, collected, 0);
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

        page.find('.view--torrent').after(button);
    }

    function start() {
        Lampa.Listener.follow('full', addButton);
    }

    if (window.appready) start();
    else {
        Lampa.Listener.follow('app', function (e) {
            if (e.type === 'ready') start();
        });
    }
})();
