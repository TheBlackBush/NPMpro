# PHP

NPMpro can serve PHP in two ways: through an external php-fpm (recommended) or through the php-fpm built into the image (not recommended).

## Which one?

Use an external php-fpm: it is updated on its own, without a new NPMpro image. The built-in php-fpm suits small setups.

## Use of external php-fpm (recommended)

1. Mount the PHP files into NPMpro: uncomment the `/var/www:/var/www` volume line of `compose.yaml`.
2. In the proxy host, open the Custom Locations tab and set the scheme of the location to `path`, with the folder of the PHP files.
3. Press the gear button of the location (administrators only), paste the block below in its text field and set `fastcgi_pass` to the address of your php-fpm (for example `unix:/run/php/php-fpm.sock` or `192.168.1.5:9000`, see [fastcgi_pass](https://nginx.org/en/docs/http/ngx_http_fastcgi_module.html#fastcgi_pass)).

```
location ~* [^/]\.php(?:$|/) {
  fastcgi_split_path_info ^(.*\.php)(/.*)$;
  try_files $fastcgi_script_name =404;
  fastcgi_pass ...; # set this to the address of your php-fpm (socket/tcp)
}
```

## Use of built-in php-fpm (not recommended)

1. Set `PHP83=true`, `PHP84=true` or `PHP85=true` in `compose.yaml` (add extensions with `PHP83_APKS`, `PHP84_APKS` or `PHP85_APKS`), and keep `SETUID` in `cap_add`.
2. In the proxy host, set the scheme to `path` with the folder of the PHP files (under `/var/www`, see the volume line above), and the forward port to 83, 84 or 85 to match the version.
3. `session.upload_progress.enabled` is off (written to `php/<version>/conf.d/00-npmpro.ini` in the data folder at every start). To turn it on, set it in a later file of that folder, for example `zz-local.ini`.
4. Extra `fastcgi_param` lines (for example `fastcgi_param PHP_VALUE "upload_max_filesize=64M";`) go into `custom_nginx/php.conf`: it is included in every PHP location of the built-in php-fpm. `fastcgi_param` lines in a host's advanced config do not reach PHP, because the PHP location sets its own parameters (`PATH_INFO`, and with an access list without pass auth an empty `HTTP_AUTHORIZATION`).
