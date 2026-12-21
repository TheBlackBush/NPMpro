## O que é um Redirection Host?

Um Redirection Host envia os visitantes de um domínio para outro endereço. Use-o quando um site muda de domínio e as ligações antigas devem continuar a funcionar, ou para enviar `www` para o nome principal.

Use **Clonar** no menu do host para copiar um host para uma nova janela de adição. A cópia começa sem os nomes de domínio, porque um domínio só pode pertencer a um host ativo.

### Detalhes

- **Nomes de Domínio**: os nomes que são redirecionados. Obrigatório. Os carateres universais só são permitidos para um novo certificado com o DNS challenge. O campo sugere os domínios das suas credenciais DNS e os nomes já em uso. Continua a ser possível escrever qualquer outro nome.
- **Descrição**: opcional, uma linha (até 255 caracteres) que diz para que serve o host. Aparece sob os nomes de domínio na lista e a pesquisa encontra-a.
- **Esquema**: o esquema do destino. "manter (igual ao pedido)" é a predefinição e mantém o `http` ou `https` da visita. Ou escolha `http` ou `https`.
- **Domínio de Destino**: o domínio para onde os visitantes são enviados, por exemplo `example.com`. Obrigatório.
- **Código HTTP**: o código de resposta. Predefinição 301 Moved permanently. Outras opções: 302 Moved temporarily, 303 See other, 307 Temporary redirect e 308 Permanent redirect. Use 301 ou 308 quando a mudança é definitiva; os browsers e os motores de pesquisa memorizam-nos.
- **Grupo**: uma etiqueta livre que mantém as listas longas arrumadas. Escolha uma em uso ou escreva um novo nome.
- **Etiquetas**: até 10 etiquetas, por exemplo "Produção" ou "laboratório caseiro". Digite uma etiqueta e pressione Enter; as etiquetas já usadas em qualquer host são sugeridas. Clique em uma etiqueta da lista para mostrar só os hosts que a têm.
- **Preservar Caminho** (desativado por predefinição): acrescenta ao destino o caminho e a query originais. Com esta opção, `old.example/a?b=1` vai para `new.example/a?b=1`. Sem ela, todos os visitantes chegam ao início do destino.

### DNS

- **No separador Detalhes**: uma linha **DNS** resume os nomes: quantos chegam a esta instância, apontam para outro lugar ou não têm endereço, e quantos ainda não foram verificados. **Abrir o separador DNS** leva ao separador.
- **Separador DNS**: uma linha por nome de domínio com o seu estado (um ícone e uma palavra) e, se o anfitrião tiver um, o registo que o NPMpro mantém para ele. Um anfitrião novo tem de ser guardado antes de os seus nomes poderem ser verificados.
- **Verificar novamente**: lê outra vez o DNS dos nomes e mostra quando foram verificados pela última vez. A verificação só lê; não altera nada.
- **Criar registo**: os utilizadores que podem gerir registos DNS podem assinalar um nome. Ao guardar, o seu registo é criado no fornecedor de DNS, e a linha indica o que será criado. Se o NPMpro não conseguir confirmar que este servidor responde, confirma você que as portas 80 e 443 chegam a ele.
- **Menu da linha** (os três pontos): **Adotar e atualizar**, **Deixar como está** e **Eliminar novamente no fornecedor**, conforme se aplicam ao registo do nome.
- **Nomes que este anfitrião já não tem**: registos de nomes que foram removidos do anfitrião, com as mesmas ações.

O NPMpro verifica os nomes do anfitrião em segundo plano depois de um guardar quando o anfitrião é novo, os seus nomes mudaram ou os seus registos DNS mudaram (um nome marcado, desmarcado ou convertido); a lista e este separador mostram o resultado quando estiver pronto. Qualquer outro guardar não volta a verificar.

Um nome coberto por um wildcard (por exemplo `*.example.com`) pode usar o wildcard ou ter o seu próprio registo. Num anfitrião novo escolha **Usar o wildcard** (o predefinido: nada é criado) ou **Registo próprio**. Num anfitrião guardado, **Converter em registo próprio** cria ao guardar o registo próprio do nome; o wildcard mantém-se. **Converter em wildcard** elimina ao guardar o registo próprio que o NPMpro criou, para que o wildcard volte a responder; um registo adotado nunca é eliminado, por isso não tem Converter em wildcard. Quando um nome já tem outro registo, **Converter em registo próprio** assume-o no mesmo guardar e escreve o endereço deste servidor. Quando o nome tem vários valores ou um CNAME, remova-os primeiro no fornecedor. **Desfazer** reverte uma conversão antes de guardar.

Nada muda no fornecedor se nenhum nome estiver assinalado.

### TLS

- **Certificado TLS**: Nenhum, Pedir um novo certificado, ou um existente. As opções abaixo precisam de um certificado.
- **Certificado mTLS**: uma autoridade de certificação de clientes. **Tornar mTLS Opcional** deixa entrar visitantes sem certificado de cliente.
- **Forçar HTTPS**: redireciona primeiro HTTP para HTTPS.
- **Suporte HTTP/3**: permite HTTP/3 (QUIC).
- **HSTS Ativado (2 Anos)**: precisa de Forçar HTTPS. **HSTS Subdomínios+Preload** precisa de HSTS.
- Para um novo certificado: **Reutilizar Chave (não recomendado)** e **Utilizar DNS Challenge**, com fornecedor, credencial e segundos de propagação.

Todas as opções TLS estão desativadas por predefinição.

### Avançado

Configuração nginx personalizada adicionada dentro do bloco server do host. Só os administradores a podem alterar; os outros utilizadores veem-na só de leitura.

### Limite de taxa

No separador **Avançado**. O cartão **Limite de taxa** começa fechado e mostra um resumo: **Desativado**, ou **Ativado** com a taxa e a rajada, o estado e **simulação**. O interruptor no seu título ativa o limite (cada IP de cliente tem o seu próprio limite, e os pedidos acima recebem um erro) e abre o cartão. Está desativado até o ativar.

- **Taxa** e **Rajada**: quantos pedidos por segundo ou por minuto um cliente pode enviar e quantos extra pode enviar de uma vez. **Predefinição** preenche valores comuns.
- **Pedidos em excesso**: **Servir de imediato**, **Atrasar todos** (abranda cada pedido acima da taxa até à taxa) ou **Atraso após** (os primeiros N pedidos acima da taxa são servidos de imediato e os seguintes abrandados; N é o número do atraso, de 1 até à rajada menos 1). Os pedidos além da rajada são recusados.
- **Estado**: os pedidos recusados recebem 429 Too Many Requests ou 503 Service Unavailable.
- As **Exclusões** nunca são limitadas; os endereços privados só se marcar **Limitar também os endereços privados**.
- **Apenas contar e registar** conta e regista mas não recusa nada, e nunca provoca um banimento do CrowdSec.

**Pedidos em excesso**, **Estado**, **Apenas contar e registar**, **Exclusões** e **Limitar também os endereços privados** estão em **Mais opções**.

Atrás de outro proxy, defina primeiro os **IPs de proxy de confiança** (Definições, Rede), ou todos os visitantes partilham o endereço do proxy. Mais na wiki: Rate limiting e CrowdSec.
