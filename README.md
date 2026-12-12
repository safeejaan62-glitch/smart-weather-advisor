# Smart Weather Advisor for Farmers

Fieldwise is a responsive agricultural weather dashboard and public project site. Its weather conditions, forecast, charts, and weather alerts are populated from Open-Meteo. The project includes PHP session authentication, a SQLite-backed admin and field store, and a portfolio landing page.

## Requirements

- PHP 8.1+ with `PDO_SQLite` and `mbstring`
- A current browser, Node.js/npm for the Tailwind build, and an internet connection for Chart.js and the Open-Meteo APIs
- HTTPS for deployment. Browser geolocation and notifications are limited to secure contexts (localhost is also treated as secure by browsers).

The Tailwind utility stylesheet is compiled locally with npm. Chart.js remains a CDN-loaded browser library and Open-Meteo is fetched by the browser. No Composer dependencies are required.

## Run in VS Code or locally

```sh
git clone https://github.com/safeejaan62-glitch/smart-weather-advisor.git
cd smart-weather-advisor
npm install
npm run tailwind:build
php -S 127.0.0.1:8000 -t .
```

In VS Code, choose **File → Open Folder…** and select `smart-weather-advisor`, then open **Terminal → Run Task → Fieldwise: start**. This builds Tailwind and starts the PHP server. Alternatively, open **Terminal → New Terminal** and run the commands above. Keep the PHP server running and open <http://127.0.0.1:8000>. The public landing page and live weather are available without signing in. The first forecast uses Nairobi as an initial location; search for any city or use the browser's location control to change it.

In another terminal, create an administrator. The email is passed as an argument; the password is requested interactively and hidden in an interactive Unix terminal:

```sh
php api/create-admin.php admin@example.com
```

Passwords must be at least 12 characters. Password hashes use PHP's `PASSWORD_DEFAULT`; the browser never receives a password hash. There is no default or demo administrator account.

By default, the SQLite database is written to the private sibling directory `../smart-weather-advisor-data/fieldwise.sqlite`, outside the web root. Set `FIELDWISE_DATA_DIR` to an absolute, writable private directory to choose another location. Keep this directory out of version control and restrict access to it. Optionally set `FIELDWISE_IP_SALT` to a long, random server-side value to make IP-based rate-limit hashes deployment-specific.

## Included functionality

- Public home, project overview, feature tour, steps, contact form, and responsive navigation.
- Admin sign-in backed by PHP sessions, password hashing, CSRF checks, session ID rotation, sign-in rate limiting, 12-hour idle expiration (30 days when “remember this device” is selected), and logout. Admin accounts are created from the CLI.
- Searchable and saved locations, browser geolocation, current conditions, hourly data, five-day forecasts, sunrise/sunset, and forecast charts.
- Field creation, editing, deletion, and field-specific live weather. Field records are isolated by admin account.
- Rule-based irrigation, sowing, harvesting, and crop-protection suggestions. The temperature trend is a five-day moving-average smoothing of forecast daily highs, not an additional weather prediction.
- Forecast-derived rain, storm, temperature, and wind alerts, with browser notification permission and optional local sound.
- Contact messages stored in SQLite. This demo does not send email; configure a mail provider before treating the form as an email channel.

## Weather, alerts, and limitations

The app calls the Open-Meteo geocoding and forecast APIs directly from the browser. Forecasts are estimates and may change. The dashboard does not use random or fabricated live weather. Browser notifications require an explicit permission grant and a supported browser; this implementation can display notifications while the page is open, but does not configure push notifications or service-worker delivery after the site is closed.

Weather suggestions are general guidance. Crop, variety, soil, growth stage, farm practice, and local conditions all matter; confirm important decisions with local agricultural expertise.

## Deployment notes

- Serve the project through PHP with the `api/` directory available to the same origin. Do not deploy the SQLite data directory inside the document root.
- Use HTTPS, secure server permissions for the SQLite directory, and a production-grade PHP web server. The session cookie is `HttpOnly`, `SameSite=Lax`, and marked `Secure` on HTTPS.
- Back up the private SQLite database securely. Contact-form submissions are retained there and are not emailed.
- A self-service password reset is intentionally not exposed; an administrator must provision a replacement account/password out of band.
- `.htaccess` supplies basic Apache headers and disables directory listings. Configure equivalent rules if the host uses another web server.

## Project layout

```text
assets/
  css/app.css
  icons/fieldwise.svg
  js/app.js
api/
  bootstrap.php
  create-admin.php
  index.php
index.html
```
