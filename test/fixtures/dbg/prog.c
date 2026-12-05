#include <stdio.h>
struct point { int x; int y; };
static int add(int a, int b)
{
    int s = a + b;
    return s;
}
int main(void)
{
    struct point p = { 3, 4 };
    int total = 0;
    for (int i = 0; i < 3; i++) {
        total = add(total, p.x + i);
    }
    printf("totale=%d\n", total);
    return total;
}
