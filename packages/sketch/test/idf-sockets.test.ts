import { describe, expect, it } from 'vitest';
import { Far, HOME_NAME, HOME_PASSWORD, type FarWait } from '../src/index.ts';
import { said, station } from './idf-station.ts';
import { ESP32, Lab } from './net-lab.ts';

/** Sockets in programs that are built like the examples of ESP-IDF. */

const SOCKETS = '#include <sys/param.h>\n#include "lwip/err.h"\n#include "lwip/sockets.h"\n#include "lwip/sys.h"\n#include <lwip/netdb.h>';
const C3 = 'espressif/esp32-c3-devkitm-1';
const lab = (things: Record<string, string>) => new Lab(Object.fromEntries(Object.entries(things).map(([uid, source]) => [uid, { item: ESP32, source }])));

const SERVER = station(
  `#define PORT 3333

static void do_retransmit(const int sock)
{
    int len;
    char rx_buffer[128];
    do {
        len = recv(sock, rx_buffer, sizeof(rx_buffer) - 1, 0);
        if (len < 0) {
            ESP_LOGE(TAG, "Error occurred during receiving: errno %d", errno);
        } else if (len == 0) {
            ESP_LOGW(TAG, "Connection closed");
        } else {
            rx_buffer[len] = 0;
            ESP_LOGI(TAG, "Received %d bytes: %s", len, rx_buffer);
            int to_write = len;
            while (to_write > 0) {
                int written = send(sock, rx_buffer + (len - to_write), to_write, 0);
                if (written < 0) {
                    ESP_LOGE(TAG, "Error occurred during sending: errno %d", errno);
                    return;
                }
                to_write -= written;
            }
        }
    } while (len > 0);
}

static void tcp_server_task(void *pvParameters)
{
    char addr_str[128];
    int addr_family = (int)pvParameters;
    int ip_protocol = 0;
    int keepAlive = 1;
    int keepIdle = 5;
    struct sockaddr_storage dest_addr;

    if (addr_family == AF_INET) {
        struct sockaddr_in *dest_addr_ip4 = (struct sockaddr_in *)&dest_addr;
        dest_addr_ip4->sin_addr.s_addr = htonl(INADDR_ANY);
        dest_addr_ip4->sin_family = AF_INET;
        dest_addr_ip4->sin_port = htons(PORT);
        ip_protocol = IPPROTO_IP;
    }
    int listen_sock = socket(addr_family, SOCK_STREAM, ip_protocol);
    if (listen_sock < 0) {
        ESP_LOGE(TAG, "Unable to create socket: errno %d", errno);
        vTaskDelete(NULL);
        return;
    }
    int opt = 1;
    setsockopt(listen_sock, SOL_SOCKET, SO_REUSEADDR, &opt, sizeof(opt));
    ESP_LOGI(TAG, "Socket created");
    int err = bind(listen_sock, (struct sockaddr *)&dest_addr, sizeof(dest_addr));
    if (err != 0) {
        ESP_LOGE(TAG, "Socket unable to bind: errno %d", errno);
        goto CLEAN_UP;
    }
    ESP_LOGI(TAG, "Socket bound, port %d", PORT);
    err = listen(listen_sock, 1);
    if (err != 0) {
        ESP_LOGE(TAG, "Error occurred during listen: errno %d", errno);
        goto CLEAN_UP;
    }
    while (1) {
        ESP_LOGI(TAG, "Socket listening");
        struct sockaddr_storage source_addr;
        socklen_t addr_len = sizeof(source_addr);
        int sock = accept(listen_sock, (struct sockaddr *)&source_addr, &addr_len);
        if (sock < 0) {
            ESP_LOGE(TAG, "Unable to accept connection: errno %d", errno);
            break;
        }
        setsockopt(sock, SOL_SOCKET, SO_KEEPALIVE, &keepAlive, sizeof(int));
        setsockopt(sock, IPPROTO_TCP, TCP_KEEPIDLE, &keepIdle, sizeof(int));
        if (source_addr.ss_family == PF_INET) {
            inet_ntoa_r(((struct sockaddr_in *)&source_addr)->sin_addr, addr_str, sizeof(addr_str) - 1);
        }
        ESP_LOGI(TAG, "Socket accepted ip address: %s", addr_str);
        do_retransmit(sock);
        shutdown(sock, 0);
        close(sock);
    }
CLEAN_UP:
    close(listen_sock);
    vTaskDelete(NULL);
}

static void work(void)
{
    xTaskCreate(tcp_server_task, "tcp_server", 4096, (void *)AF_INET, 5, NULL);
}`,
  { heads: SOCKETS },
);

/** `after` runs once the connection is there. */
const client = (address: string, port = 3333, rounds = 2) =>
  station(
    `#define HOST_IP_ADDR "${address}"
#define PORT ${port}
static const char *payload = "Message from ESP32 ";

static void tcp_client(void)
{
    char rx_buffer[128];
    char host_ip[] = HOST_IP_ADDR;
    struct sockaddr_in dest_addr;
    inet_pton(AF_INET, host_ip, &dest_addr.sin_addr);
    dest_addr.sin_family = AF_INET;
    dest_addr.sin_port = htons(PORT);
    vTaskDelay(pdMS_TO_TICKS(3000));
    int sock = socket(AF_INET, SOCK_STREAM, IPPROTO_IP);
    if (sock < 0) {
        ESP_LOGE(TAG, "Unable to create socket: errno %d", errno);
        return;
    }
    ESP_LOGI(TAG, "Socket created, connecting to %s:%d", host_ip, PORT);
    int err = connect(sock, (struct sockaddr *)&dest_addr, sizeof(dest_addr));
    if (err != 0) {
        ESP_LOGE(TAG, "Socket unable to connect: errno %d, %s", errno, strerror(errno));
        close(sock);
        return;
    }
    ESP_LOGI(TAG, "Successfully connected");
    for (int i = 0; i < ${rounds}; i++) {
        err = send(sock, payload, strlen(payload), 0);
        if (err < 0) {
            ESP_LOGE(TAG, "Error occurred during sending: errno %d", errno);
            break;
        }
        int len = recv(sock, rx_buffer, sizeof(rx_buffer) - 1, 0);
        if (len < 0) {
            ESP_LOGE(TAG, "recv failed: errno %d", errno);
            break;
        }
        rx_buffer[len] = 0;
        ESP_LOGI(TAG, "Received %d bytes from %s:", len, host_ip);
        ESP_LOGI(TAG, "%s", rx_buffer);
        vTaskDelay(500 / portTICK_PERIOD_MS);
    }
    shutdown(sock, 0);
    close(sock);
}
static void work(void) { tcp_client(); }`,
    { heads: SOCKETS },
  );

describe('TCP', () => {
  it('a client and a server talk', () => {
    const l = lab({ s: SERVER, u: client('192.168.1.100') }).run(8);
    expect(said(l, 's').slice(2)).toEqual([
      'I Socket created',
      'I Socket bound, port 3333',
      'I Socket listening',
      'I Socket accepted ip address: 192.168.1.101',
      'I Received 19 bytes: Message from ESP32',
      'I Received 19 bytes: Message from ESP32',
      'W Connection closed',
      'I Socket listening',
    ]);
    expect(said(l).slice(2)).toEqual(['I Socket created, connecting to 192.168.1.100:3333', 'I Successfully connected', 'I Received 19 bytes from 192.168.1.100:', 'I Message from ESP32', 'I Received 19 bytes from 192.168.1.100:', 'I Message from ESP32']);
  });
  it('a closed port, and an address that nobody has', () => {
    const closed = lab({ s: station('static void work(void) { }'), u: client('192.168.1.100') }).run(8);
    expect(said(closed).at(-1)).toBe('E Socket unable to connect: errno 104, Connection reset by peer');
    expect(closed.notes()).toContain('There is a board at 192.168.1.100, but it does not listen at port 3333. Does its program have listen(…)');
    const nobody = lab({ u: client('192.168.1.77') }).run(12);
    expect(said(nobody).at(-1)).toBe('I Socket created, connecting to 192.168.1.77:3333');
    expect(said(nobody.run(16)).at(-1)).toBe('E Socket unable to connect: errno 113, Software caused connection abort');
    expect(nobody.notes()).toContain('Nobody in this network has the address 192.168.1.77');
  });
  it('a page asked for by hand, with a name and a time limit', () => {
    const l = lab({
      u: station(
        `#define WEB_SERVER "example.com"
#define WEB_PORT "80"
#define WEB_PATH "/"
static const char *REQUEST = "GET " WEB_PATH " HTTP/1.0\\r\\n"
    "Host: " WEB_SERVER ":" WEB_PORT "\\r\\n"
    "User-Agent: esp-idf/1.0 esp32\\r\\n"
    "\\r\\n";
static void work(void)
{
    const struct addrinfo hints = {
        .ai_family = AF_INET,
        .ai_socktype = SOCK_STREAM,
    };
    struct addrinfo *res;
    struct in_addr *addr;
    int s, r;
    char recv_buf[64];
    int err = getaddrinfo(WEB_SERVER, WEB_PORT, &hints, &res);
    if (err != 0 || res == NULL) {
        ESP_LOGE(TAG, "DNS lookup failed err=%d res=%p", err, res);
        return;
    }
    addr = &((struct sockaddr_in *)res->ai_addr)->sin_addr;
    ESP_LOGI(TAG, "DNS lookup succeeded. IP is a number: %d", inet_addr(inet_ntoa(*addr)) == addr->s_addr);
    s = socket(res->ai_family, res->ai_socktype, 0);
    if (s < 0) { ESP_LOGE(TAG, "... Failed to allocate socket."); freeaddrinfo(res); return; }
    if (connect(s, res->ai_addr, res->ai_addrlen) != 0) {
        ESP_LOGE(TAG, "... socket connect failed errno=%d", errno);
        close(s); freeaddrinfo(res); return;
    }
    freeaddrinfo(res);
    if (write(s, REQUEST, strlen(REQUEST)) < 0) { ESP_LOGE(TAG, "... socket send failed"); close(s); return; }
    struct timeval receiving_timeout;
    receiving_timeout.tv_sec = 5;
    receiving_timeout.tv_usec = 0;
    if (setsockopt(s, SOL_SOCKET, SO_RCVTIMEO, &receiving_timeout, sizeof(receiving_timeout)) < 0) { close(s); return; }
    int all = 0;
    do {
        bzero(recv_buf, sizeof(recv_buf));
        r = read(s, recv_buf, sizeof(recv_buf) - 1);
        if (all == 0) { printf("%.15s\\n", recv_buf); }
        all += r;
    } while (r > 0);
    ESP_LOGI(TAG, "... done reading from socket. Last read return=%d errno=%d.", r, errno);
    close(s);
}`,
        { heads: SOCKETS },
      ),
    });
    const wait: FarWait = { stop: () => {}, answer: { status: 200, reason: 'OK', headers: [['Content-Type', 'text/plain']], body: 'x'.repeat(300) } };
    l.net.far = new Far({ ask: () => wait, dial: () => { throw new Error('no broker here'); } }, () => l.now * 1000);
    l.net.far.on = true;
    l.run(8);
    expect(said(l).slice(2)).toEqual(['I DNS lookup succeeded. IP is a number: 1', expect.stringMatching(/^HTTP\/1\.\d 200 OK/), 'I ... done reading from socket. Last read return=0 errno=0.']);
  });
  it('select and sockets that do not wait', () => {
    const l = lab({
      s: SERVER,
      u: station(
        `static void work(void)
{
    vTaskDelay(pdMS_TO_TICKS(3000));
    struct sockaddr_in to = { .sin_family = AF_INET, .sin_port = htons(3333), .sin_addr.s_addr = inet_addr("192.168.1.100") };
    int s = socket(AF_INET, SOCK_STREAM, 0);
    fcntl(s, F_SETFL, fcntl(s, F_GETFL, 0) | O_NONBLOCK);
    int r = connect(s, (struct sockaddr *)&to, sizeof(to));
    printf("connect %d, in progress %d\\n", r, errno == EINPROGRESS);
    fd_set out;
    FD_ZERO(&out);
    FD_SET(s, &out);
    struct timeval tv = { .tv_sec = 1, .tv_usec = 0 };
    r = select(s + 1, NULL, &out, NULL, &tv);
    int error = -1;
    socklen_t len = sizeof(error);
    getsockopt(s, SOL_SOCKET, SO_ERROR, (void *)&error, &len);
    printf("select %d, set %d, error %d\\n", r, FD_ISSET(s, &out) != 0, error);
    char b[16];
    r = recv(s, b, sizeof(b), 0);
    printf("recv %d, try again %d\\n", r, errno == EAGAIN);
    send(s, "hello", 5, 0);
    fd_set in;
    FD_ZERO(&in);
    FD_SET(s, &in);
    r = select(s + 1, &in, NULL, NULL, &tv);
    int n = recv(s, b, sizeof(b) - 1, 0);
    b[n] = 0;
    printf("select %d, got %s\\n", r, b);
    FD_ZERO(&in);
    FD_SET(s, &in);
    tv.tv_sec = 0;
    tv.tv_usec = 250000;
    int64_t before = esp_timer_get_time();
    r = select(s + 1, &in, NULL, NULL, &tv);
    printf("select %d after %d ms, set %d\\n", r, (int)((esp_timer_get_time() - before) / 1000), FD_ISSET(s, &in) != 0);
    close(s);
    r = send(s, "x", 1, 0);
    printf("closed %d %d\\n", r, errno == EBADF);
}`,
        { heads: SOCKETS },
      ),
    }).run(8);
    expect(said(l).slice(2)).toEqual(['connect -1, in progress 1', 'select 1, set 1, error 0', 'recv -1, try again 1', 'select 1, got hello', 'select 0 after 250 ms, set 0', 'closed -1 1']);
  });
  it('answers the phone', () => {
    const l = lab({
      u: station(
        `static void work(void)
{
    int server = socket(AF_INET, SOCK_STREAM, IPPROTO_TCP);
    struct sockaddr_in here = { 0 };
    here.sin_family = AF_INET;
    here.sin_addr.s_addr = htonl(INADDR_ANY);
    here.sin_port = htons(80);
    bind(server, (struct sockaddr *)&here, sizeof(here));
    listen(server, 5);
    for (;;) {
        struct sockaddr_in from;
        socklen_t size = sizeof(from);
        int c = accept(server, (struct sockaddr *)&from, &size);
        char line[256];
        int n = recv(c, line, sizeof(line) - 1, 0);
        line[n] = 0;
        printf("%.10s from %s\\n", line, inet_ntoa(from.sin_addr));
        const char *page = "HTTP/1.1 200 OK\\r\\nContent-Type: text/plain\\r\\nContent-Length: 5\\r\\n\\r\\nhello";
        send(c, page, strlen(page), 0);
        close(c);
    }
}`,
        { heads: SOCKETS },
      ),
    }).run(3);
    l.net.joins(l.net.phone, HOME_NAME, HOME_PASSWORD, l.now, 1);
    expect(l.run(1.5).ask('http://192.168.1.100/a').body).toBe('hello');
    expect(said(l).at(-1)).toMatch(/^GET \/a HTTP? from 192\.168\.1\.\d+$/);
  });
});

describe('UDP', () => {
  const talk = (to: string) =>
    station(
      `static void work(void)
{
    char rx_buffer[128];
    struct sockaddr_in dest_addr;
    dest_addr.sin_addr.s_addr = inet_addr("${to}");
    dest_addr.sin_family = AF_INET;
    dest_addr.sin_port = htons(3333);
    vTaskDelay(pdMS_TO_TICKS(3000));
    int sock = socket(AF_INET, SOCK_DGRAM, IPPROTO_IP);
    struct timeval timeout;
    timeout.tv_sec = 1;
    timeout.tv_usec = 0;
    setsockopt(sock, SOL_SOCKET, SO_RCVTIMEO, &timeout, sizeof timeout);
    for (int i = 0; i < 2; i++) {
        int err = sendto(sock, "ping", 4, 0, (struct sockaddr *)&dest_addr, sizeof(dest_addr));
        if (err < 0) { ESP_LOGE(TAG, "Error occurred during sending: errno %d", errno); break; }
        struct sockaddr_storage source_addr;
        socklen_t socklen = sizeof(source_addr);
        int len = recvfrom(sock, rx_buffer, sizeof(rx_buffer) - 1, 0, (struct sockaddr *)&source_addr, &socklen);
        if (len < 0) { ESP_LOGE(TAG, "recvfrom failed: errno %d", errno); continue; }
        rx_buffer[len] = 0;
        struct sockaddr_in *s = (struct sockaddr_in *)&source_addr;
        ESP_LOGI(TAG, "%s from %s:%d", rx_buffer, inet_ntoa(s->sin_addr), ntohs(s->sin_port));
    }
    close(sock);
}`,
      { heads: SOCKETS },
    );
  const echo = station(
    `static void work(void)
{
    char rx_buffer[128];
    char addr_str[128];
    struct sockaddr_in6 dest_addr;
    struct sockaddr_in *dest_addr_ip4 = (struct sockaddr_in *)&dest_addr;
    dest_addr_ip4->sin_addr.s_addr = htonl(INADDR_ANY);
    dest_addr_ip4->sin_family = AF_INET;
    dest_addr_ip4->sin_port = htons(3333);
    int sock = socket(AF_INET, SOCK_DGRAM, IPPROTO_IP);
    int err = bind(sock, (struct sockaddr *)&dest_addr, sizeof(dest_addr));
    if (err < 0) { ESP_LOGE(TAG, "Socket unable to bind: errno %d", errno); }
    while (1) {
        struct sockaddr_storage source_addr;
        socklen_t socklen = sizeof(source_addr);
        int len = recvfrom(sock, rx_buffer, sizeof(rx_buffer) - 1, 0, (struct sockaddr *)&source_addr, &socklen);
        if (len < 0) break;
        inet_ntoa_r(((struct sockaddr_in *)&source_addr)->sin_addr, addr_str, sizeof(addr_str) - 1);
        rx_buffer[len] = 0;
        ESP_LOGI(TAG, "Received %d bytes from %s: %s", len, addr_str, rx_buffer);
        sendto(sock, rx_buffer, len, 0, (struct sockaddr *)&source_addr, sizeof(source_addr));
    }
}`,
    { heads: SOCKETS },
  );
  it('messages go there and back, and to everybody', () => {
    const l = lab({ s: echo, u: talk('192.168.1.100') }).run(7);
    expect(said(l).slice(2)).toEqual(['I ping from 192.168.1.100:3333', 'I ping from 192.168.1.100:3333']);
    expect(said(l, 's').at(-1)).toBe('I Received 4 bytes from 192.168.1.101: ping');
    expect(said(lab({ s: echo, u: talk('255.255.255.255') }).run(7)).at(-1)).toBe('I ping from 192.168.1.100:3333');
  });
  it('waits no longer than it is told', () => {
    expect(said(lab({ u: talk('192.168.1.77') }).run(8)).slice(2)).toEqual(['E recvfrom failed: errno 11', 'E recvfrom failed: errno 11']);
  });
});

describe('what goes wrong', () => {
  it('no network, no eleventh socket, no IPv6', () => {
    const l = new Lab({
      u: {
        item: C3,
        source: `#include <stdio.h>
#include <string.h>
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "esp_netif.h"
#include "esp_event.h"
#include "lwip/sockets.h"
#include "lwip/netdb.h"
void app_main(void)
{
    ESP_ERROR_CHECK(esp_netif_init());
    ESP_ERROR_CHECK(esp_event_loop_create_default());
    struct sockaddr_in to = { .sin_family = AF_INET, .sin_port = htons(80) };
    inet_pton(AF_INET, "192.168.1.1", &to.sin_addr);
    int s = socket(AF_INET, SOCK_STREAM, 0);
    printf("first %d\\n", s);
    int r = connect(s, (struct sockaddr *)&to, sizeof(to));
    printf("connect %d %s\\n", r, strerror(errno));
    struct addrinfo *res;
    printf("name %d\\n", getaddrinfo("example.com", "80", NULL, &res));
    int last = 0;
    for (int i = 0; i < 10; i++) last = socket(AF_INET, SOCK_DGRAM, 0);
    printf("last %d %s\\n", last, strerror(errno));
    close(s);
    printf("six %d", socket(AF_INET6, SOCK_STREAM, 0));
    printf(" %s\\n", strerror(errno));
}`,
      },
    }).run(1);
    expect(said(l).slice(-5)).toEqual(['first 54', 'connect -1 Host is unreachable', 'name 202', 'last -1 Too many open files in system', 'six -1 Address family not supported by protocol family']);
    expect(l.notes()).toContain('The board is in no network yet. esp_wifi_start() and esp_wifi_connect() come first');
    expect(l.turkish()).toContain('Aynı anda en çok 10 soket açık olabilir.');
    expect(l.notes()).toContain('use AF_INET in place of AF_INET6');
  });
});
