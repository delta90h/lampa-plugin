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

    function showList(movie, items, quality) {
        var filter = QUALITIES[quality];

        var found = items.filter(function (item) {
            return !filter.test || filter.test.test(item.Title);
        }).slice(0, MAX_ITEMS);

        var rows = [{ title: 'Качество: ' + filter.title, subtitle: 'Показано раздач: ' + found.length, choose: true }];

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
                if (row.choose) chooseQuality(movie, items, quality);
                else play(movie, items, quality, row.torrent);
            }
        });
    }

    function chooseQuality(movie, items, quality) {
        Lampa.Select.show({
            title: 'Качество',
            items: QUALITIES.map(function (q, index) {
                return { title: q.title, index: index, selected: index === quality };
            }),
            onBack: function () {
                showList(movie, items, quality);
            },
            onSelect: function (row) {
                showList(movie, items, row.index);
            }
        });
    }

    function play(movie, items, quality, item) {
        // Возвращаем управление странице: на Android раздачу может открыть отдельное приложение
        toContent();

        Lampa.Torrent.start({
            title: item.Title,
            MagnetUri: item.MagnetUri,
            Link: item.Link,
            poster: movie.poster_path ? Lampa.Api.img(movie.poster_path) : (movie.img || '')
        }, movie);

        Lampa.Torrent.back(function () {
            showList(movie, items, quality);
        });
    }

    function open(movie) {
        if (!jackett().url) return Lampa.Noty.show('Укажите адрес и ключ Jackett: Настройки → Парсер');

        var serial = !!(movie.original_name || movie.number_of_seasons);
        var year = serial ? '' : String(movie.release_date || '').slice(0, 4);
        var network = new Lampa.Reguest();
        var cancelled = false;
        var queries = [];

        [movie.title || movie.name, movie.original_title || movie.original_name].forEach(function (name) {
            var query = name ? (name + ' ' + year).trim() : '';

            if (query && queries.indexOf(query) < 0) queries.push(query);
        });

        function finish() {
            Lampa.Loading.stop();
        }

        // Второе название пробуем, только если по первому пусто: трекеры не любят частые запросы
        function next() {
            search(network, queries.shift(), serial, function (items) {
                if (cancelled) return;
                if (!items.length && queries.length) return next();

                finish();

                if (items.length) showList(movie, items, 0);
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
