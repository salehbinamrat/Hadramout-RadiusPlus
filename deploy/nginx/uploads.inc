# The API decides file ownership even for legacy URLs. Never alias the upload tree.
location ^~ /uploads/ {
    access_log off;
    error_log /dev/null;
    rewrite ^ /api$uri last;
}

location ^~ /api/uploads/ {
    # Nginx includes the filename in access logs and upstream error messages.
    access_log off;
    error_log /dev/null;
    proxy_pass http://127.0.0.1:3001/api/uploads/;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_cache off;
    proxy_buffering off;
    proxy_hide_header Cache-Control;
    proxy_hide_header Expires;
    proxy_hide_header CDN-Cache-Control;
    proxy_hide_header Cloudflare-CDN-Cache-Control;
    proxy_hide_header Referrer-Policy;
    add_header Cache-Control "private, no-store" always;
    add_header CDN-Cache-Control "no-store" always;
    add_header Referrer-Policy "no-referrer" always;
}
