# Allegro – rozłącz te same oferty

Userscript, który przywraca na Allegro rozłączanie ofert. Przechodzi przez wszystkie strony wyników i każdy przycisk „Porównaj X ofert”, a potem pokazuje wszystkie oferty na jednej liście, posortowane tak, jak chcesz.

Fork projektu [picakia/allegro-rozlacz-oferty](https://github.com/picakia/allegro-rozlacz-oferty).

## Instalacja

1. Zainstaluj menedżer skryptów: [Tampermonkey](https://www.tampermonkey.net/) lub [Violentmonkey](https://violentmonkey.github.io/). Na telefonie działa w Firefoksie na Androidzie.
2. Kliknij **[AllegroRozlaczV2.user.js](https://raw.githubusercontent.com/wierucha/allegro-rozlacz-oferty/master/AllegroRozlaczV2.user.js)** i potwierdź instalację. Nowe wersje będą się instalować same.

> **Masz wersję sprzed 2.0.0?** Zainstaluj skrypt jeszcze raz z linku powyżej. Zmienił się sposób numerowania wersji i starsza instalacja nie zaktualizuje się sama.

## Jak używać

Wyszukaj coś na Allegro i kliknij **„Rozłącz te same oferty”** obok sortowania. Oferty pojawiają się na liście już w trakcie pobierania, a pobieranie możesz w każdej chwili przerwać i potem wznowić.

Im mniej stron wyników, tym szybciej i mniejsze ryzyko blokady, więc warto najpierw zawęzić wyszukiwanie filtrami. Jeśli Allegro poprosi o captchę, rozwiąż ją w okienku, a pobieranie ruszy dalej samo.

## Funkcje

- **Wszystkie oferty na jednej liście**, także z Allegro Lokalnie
- **Koszyk i ulubione** działają prosto z listy
- **Oferty promowane** na końcu listy albo ukryte
- **Ukrywanie** pojedynczych ofert i wszystkich ofert danego sprzedawcy
- **Cena z dostawą** na pierwszym planie i filtr „Darmowa dostawa”
- **Nowe oferty i zmiany cen** od ostatniego rozłączenia tego samego wyszukiwania
- **Grupowanie według sprzedawców**, żeby łatwiej kupić kilka rzeczy z jedną przesyłką
- **Porównywarka** do 4 ofert obok siebie
- **Szukanie w opisach** ofert, których Allegro już nie przeszukuje
- **Galeria zdjęć** z podglądem po najechaniu (na telefonie przesuwanie palcem)
- **Filtry i sortowanie** działają na pobranych ofertach, bez ponownego pobierania
- **Powrót „Wstecz”** z oferty przywraca listę w tym samym miejscu
- **Samo rozłączanie** małych wyszukiwań, bez klikania (do włączenia w ustawieniach ⚙)

Wszystkie dane (ukryci sprzedawcy, zapamiętane ceny) zostają tylko w Twojej przeglądarce.

## Licencja

[MIT](LICENSE)
