## O que é um Stream?

Uma funcionalidade relativamente recente no Nginx, um *Stream* serve para encaminhar
tráfego TCP/UDP diretamente para outro computador na rede.

Se estiveres a executar servidores de jogos, FTP ou SSH, isto pode ser bastante útil.

As **Etiquetas** (até 10) identificam o host; clique em uma delas na lista para filtrar por ela.

### Balanceamento de carga

**Adicionar servidor**, abaixo da linha de encaminhamento, envia um stream para mais do que um servidor. O seletor **Método** aparece a partir de dois servidores:

- **Round robin**: os servidores recebem por turnos (predefinição).
- **Menos ligações**: a ligação seguinte vai para o servidor com menos ligações abertas. Bom para ligações de longa duração.
- **Hash**: o mesmo endereço de cliente chega sempre ao mesmo servidor.
- **Aleatório (duas escolhas)**: escolhe dois servidores ao acaso e usa o que tem menos ligações.

Cada servidor tem as opções **Peso** (um peso maior recebe mais ligações), **Falhas máx.** e **Tempo de falha**, **Reserva** (só recebe ligações quando os outros servidores estão indisponíveis) e **Inativo** (não recebe ligações). A reserva é recusada com hash e aleatório. Cada servidor precisa de uma porta, incluindo a porta de encaminhamento (um socket `unix:` não leva nenhuma).

Os servidores são retirados após pedidos falhados (falhas máx. dentro do tempo de falha) e voltam depois do tempo de falha. O NPMpro não envia verificações de estado.

TCP e UDP funcionam da mesma forma; o UDP distribui por sessão de cliente de datagramas. O TLS para o upstream e o protocolo proxy aplicam-se por igual a cada servidor. Não é possível adicionar servidores a um stream em `$server_port`, nem quando o host de encaminhamento é um nome `cu_` ou contém uma variável (`$`); mudar a porta de encaminhamento para `$server_port` remove-os com um aviso. Um upstream `cu_` personalizado continua possível para configurações avançadas (ver Load balancing na wiki).

### Limite de conexões

No separador Avançado, o cartão **Limite de conexões** começa fechado com um resumo (**Desativado**, ou **Ativado** com as conexões e **simulação**); o interruptor no seu título ativa o limite e abre o cartão, para limitar quantas conexões um IP de cliente pode manter abertas ao mesmo tempo com o stream. As conexões acima de **Máx. de conexões por IP de cliente** são fechadas. As conexões TCP e as sessões UDP são contadas separadamente. Um stream vê o endereço do cliente que se liga a ele, nunca `X-Forwarded-For`: atrás de um proxy TCP ou de um balanceador de carga, todos os clientes compartilham um endereço e um limite. **Apenas contar e registar** regista o que seria recusado e não bloqueia ninguém. Nenhum cenário do CrowdSec lê estas linhas. Mais na wiki: Rate limiting (Streams).
