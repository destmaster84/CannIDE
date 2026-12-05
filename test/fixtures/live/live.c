#include <stdint.h>
#include <stdio.h>
#include <string.h>
#include <unistd.h>

typedef struct { int16_t x; uint8_t flag; float gain; } cfg_t;
volatile uint32_t counter = 0;
volatile double temperature = 20.5;
int16_t samples[8] = {1, -2, 3, -4, 5, -6, 7, -8};
char name[16] = "CannIDE";
cfg_t cfg = { -7, 1, 1.5f };
const char *msg = "hello";
uint8_t *ptr;
uint8_t raw[4] = {0xde, 0xad, 0xbe, 0xef};

int add(int a, int b) {
  int s = a + b;   /* line 17 */
  return s;
}

int main(void) {
  ptr = raw;
  int local = 3;
  for (;;) {
    counter++;
    temperature += 0.25;
    samples[0] = (int16_t)counter;
    local = add(local, 1);   /* line 28 */
    usleep(20000);
  }
  return 0;
}
