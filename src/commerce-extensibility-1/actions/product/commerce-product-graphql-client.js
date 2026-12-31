import { getCommerceInstance } from "@adobe/aio-commerce-lib-app";
import { GraphQLClient } from "graphql-request";

const PRODUCTS_QUERY = `
  query GetProducts($pageSize: Int!, $currentPage: Int!) {
    products(search: "", pageSize: $pageSize, currentPage: $currentPage) {
      items {
        name
        sku
        price_range {
          minimum_price {
            regular_price {
              value
              currency
            }
          }
        }
        stock_status
      }
      total_count
    }
  }
`;
function createGraphqlClient(baseUrl, headers = {}) {
  if (typeof baseUrl !== "string") {
    throw new TypeError(
      `The "baseUrl" argument must be of type string. Received ${typeof baseUrl}`,
    );
  }
  return new GraphQLClient(baseUrl, {
    headers: {
      "Content-Type": "application/json",
      ...headers,
    },
  });
}

async function queryProducts(pageSize, currentPage) {
  const commerce = await getCommerceInstance();
  const baseUrl = `${commerce.baseUrl}/graphql`;

  const client = createGraphqlClient(baseUrl);
  return await client.request(PRODUCTS_QUERY, {
    currentPage,
    pageSize,
  });
}

export { queryProducts };
